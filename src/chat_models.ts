import { withAbort } from "./async.js";
import { toJsonSchema, Validator } from "@langchain/core/utils/json_schema";
import type { SerializableSchema } from "@langchain/core/utils/standard_schema";
import type { ZodV3Like, ZodV4Like } from "@langchain/core/utils/types";
import { RunnableLambda, type Runnable } from "@langchain/core/runnables";
import type {
  BaseLanguageModelInput,
  StructuredOutputMethodOptions,
} from "@langchain/core/language_models/base";
import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BaseChatModelParams,
  type LangSmithParams,
  type BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  AIMessageChunk,
  SystemMessage,
  type BaseMessage,
  type UsageMetadata,
} from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { convertToOpenAITool } from "@langchain/core/utils/function_calling";
import {
  WorkersAITransport,
  responseModelMetadata,
  type EndpointFormat,
  type CloudflareConnection,
} from "./transport.js";
import { getModelBehavior } from "./model-behavior.js";

type RecordValue = Record<string, any>;
export interface ChatCloudflareWorkersAICallOptions extends BaseChatModelCallOptions {
  tools?: RecordValue[];
  schemaInstruction?: string;
  response_format?: RecordValue;
  max_tokens?: number;
  temperature?: number;
  modelKwargs?: RecordValue;
}
export interface ChatCloudflareWorkersAIParams
  extends BaseChatModelParams, CloudflareConnection {
  model: string;
  endpointFormat?: EndpointFormat;
  temperature?: number;
  maxTokens?: number;
  modelKwargs?: RecordValue;
}
function usageMetadata(
  usage: RecordValue | undefined,
): UsageMetadata | undefined {
  if (!usage) return undefined;
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (typeof input !== "number" || typeof output !== "number") return undefined;
  return {
    input_tokens: input,
    output_tokens: output,
    total_tokens: usage.total_tokens ?? input + output,
  };
}
export function cloudflareMessage(message: BaseMessage): RecordValue {
  const kind = message.type;
  const role =
    kind === "human"
      ? "user"
      : kind === "ai"
        ? "assistant"
        : kind === "generic"
          ? (message as unknown as { role: string }).role
          : kind;
  const blocks = Array.isArray(message.content) ? message.content : undefined;
  const thinking = blocks
    ?.filter((block) => block.type === "thinking" || block.type === "reasoning")
    .map((block) => block.thinking ?? block.reasoning ?? "")
    .join("");
  const visible = blocks?.filter(
    (block) =>
      !["thinking", "reasoning"].includes(block.type) &&
      !(kind === "ai" && block.type === "tool_call"),
  );
  const content = visible?.every((block) => block.type === "text")
    ? visible.map((block) => block.text).join("")
    : (visible ?? message.content);
  const result: RecordValue = { role, content };
  if (thinking) result.reasoning_content = thinking;
  if (message.name) result.name = message.name;
  if (kind === "tool")
    result.tool_call_id = (
      message as unknown as { tool_call_id: string }
    ).tool_call_id;
  if (kind === "ai") {
    const ai = message as AIMessage;
    if (ai.tool_calls?.length)
      result.tool_calls = ai.tool_calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }));
    if (!ai.tool_calls?.length && ai.additional_kwargs.function_call)
      result.function_call = ai.additional_kwargs.function_call;
    for (const key of ["reasoning", "reasoning_content"])
      if (typeof ai.additional_kwargs[key] === "string")
        result[key] = ai.additional_kwargs[key];
  }
  for (const [key, value] of Object.entries(message.additional_kwargs))
    if (
      !Object.hasOwn(result, key) &&
      !["function_call", "tool_calls"].includes(key)
    )
      Object.defineProperty(result, key, {
        value,
        enumerable: true,
        writable: true,
      });
  return result;
}
async function* events(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<RecordValue> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const parse = (value: string): RecordValue | null => {
    if (value === "[DONE]") return null;
    const event = JSON.parse(value);
    if (!event || typeof event !== "object" || Array.isArray(event))
      throw new Error("Invalid Workers AI SSE event");
    return event;
  };
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await withAbort(reader.read(), signal);
      buffer += decoder.decode(value, { stream: !done });
      if (done && buffer && !buffer.endsWith("\n")) buffer += "\n";
      let newline: number;
      while ((newline = buffer.search(/[\r\n]/)) !== -1) {
        if (!done && buffer[newline] === "\r" && newline === buffer.length - 1)
          break;
        const line = buffer.slice(0, newline);
        const width =
          buffer[newline] === "\r" && buffer[newline + 1] === "\n" ? 2 : 1;
        buffer = buffer.slice(newline + width);
        if (line.startsWith("data:"))
          data.push(line.slice(5).replace(/^ /, ""));
        else if (line === "" && data.length) {
          const event = parse(data.join("\n"));
          data = [];
          if (!event) return;
          yield event;
        }
      }
      if (done) {
        if (data.length) {
          const event = parse(data.join("\n"));
          if (event) yield event;
        }
        return;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
/** Native Workers AI model; deliberately independent of ChatOpenAI internals. */
export class ChatCloudflareWorkersAI extends BaseChatModel<ChatCloudflareWorkersAICallOptions> {
  static lc_name() {
    return "ChatCloudflareWorkersAI";
  }
  readonly model: string;
  private readonly params: ChatCloudflareWorkersAIParams;
  private readonly transport: WorkersAITransport;
  constructor(params: ChatCloudflareWorkersAIParams) {
    super({ ...params, maxRetries: params.maxRetries ?? 2 });
    this.params = { temperature: 0.7, ...params };
    this.model = params.model;
    const auto = this.model.toLowerCase() === "cloudflare/auto";
    if (
      !auto &&
      (params.aigSessionId || params.aigTurnId || params.aigNoSessionAffinity)
    )
      throw new Error("Auto Router session controls require cloudflare/auto");
    if (
      auto &&
      (!params.aiGateway ||
        !params.aigAllowedModels?.length ||
        params.aigAllowedModels.some((model) => !model.startsWith("@cf/")))
    )
      throw new Error(
        "Auto Router requires aiGateway and aigAllowedModels containing Workers AI IDs",
      );
    if (
      !params.binding &&
      (auto || this.model.toLowerCase().startsWith("dynamic/")) &&
      params.endpointFormat !== "openai_compatible"
    )
      throw new Error(
        "Gateway routes over REST require endpointFormat: openai_compatible",
      );
    this.transport = new WorkersAITransport(params, params.endpointFormat);
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "ChatCloudflareWorkersAI(" + this.model + ")";
  }
  override getLsParams(options: this["ParsedCallOptions"]): LangSmithParams {
    return {
      ls_provider: "cloudflare-workers-ai",
      ls_model_name: this.model,
      ls_model_type: "chat",
      ls_temperature: options.temperature ?? this.params.temperature,
      ls_max_tokens: options.max_tokens ?? this.params.maxTokens,
      ls_stop: options.stop,
    };
  }
  _llmType() {
    return "cloudflare_workersai";
  }
  override get callKeys() {
    return [
      ...super.callKeys,
      "tools",
      "response_format",
      "max_tokens",
      "temperature",
      "modelKwargs",
      "schemaInstruction",
    ];
  }
  override bindTools(
    tools: BindToolsInput[],
    kwargs?: Partial<ChatCloudflareWorkersAICallOptions>,
  ): Runnable<
    BaseLanguageModelInput,
    AIMessageChunk,
    ChatCloudflareWorkersAICallOptions
  > {
    return this.withConfig({
      ...kwargs,
      tools: tools.map((tool) => {
        const formatted = convertToOpenAITool(tool);
        return {
          ...formatted,
          function: {
            ...formatted.function,
            parameters: {
              $schema: "http://json-schema.org/draft-07/schema#",
              additionalProperties: false,
              ...formatted.function.parameters,
            },
          },
        };
      }),
    });
  }

  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | RecordValue,
    config?: StructuredOutputMethodOptions<false>,
  ): Runnable<BaseLanguageModelInput, T>;
  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | RecordValue,
    config: StructuredOutputMethodOptions<true>,
  ): Runnable<
    BaseLanguageModelInput,
    { raw: BaseMessage; parsed: T; parsing_error?: unknown }
  >;
  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | RecordValue,
    config: StructuredOutputMethodOptions<boolean> = {},
  ): Runnable<BaseLanguageModelInput, any> {
    const behavior = getModelBehavior(this.model);
    const method = config.method ?? "functionCalling";
    if (!["functionCalling", "jsonMode", "jsonSchema"].includes(method))
      throw new Error("Unsupported structured output method");
    if (config.strict)
      throw new Error(
        "Strict schema enforcement cannot be guaranteed for every Workers AI model",
      );
    const declared = schema as RecordValue;
    const functionSchema =
      declared.type === "function" && declared.function?.parameters
        ? declared.function
        : declared.parameters
          ? declared
          : undefined;
    const rawSchema = toJsonSchema(functionSchema?.parameters ?? schema);
    const validator = new Validator(
      rawSchema as ConstructorParameters<typeof Validator>[0],
    );
    const name = config.name ?? functionSchema?.name ?? "extract";
    const native =
      method !== "functionCalling" || behavior.useJsonObjectForStructuredOutput;
    const settings: Partial<ChatCloudflareWorkersAICallOptions> = {};
    if (native) {
      const mode =
        method === "jsonMode" ? "json_object" : behavior.jsonSchemaMode;
      settings.response_format =
        mode === "json_schema_rf" || mode === "guided_json"
          ? { type: "json_schema", json_schema: rawSchema }
          : { type: "json_object" };
      if (mode === "json_object" && method !== "jsonMode")
        settings.schemaInstruction =
          "Return only valid JSON matching this schema: " +
          JSON.stringify(rawSchema);
      if (
        this.params.maxTokens === undefined &&
        behavior.supportsReasoningContent &&
        method !== "jsonMode"
      )
        settings.max_tokens = 4096;
    } else {
      settings.tools = [
        convertToOpenAITool({
          name,
          description: "Return structured output",
          parameters: rawSchema,
        }),
      ];
      settings.tool_choice = name;
    }
    const llm = this.withConfig(settings);
    return RunnableLambda.from(
      async (input: BaseLanguageModelInput, options) => {
        // Model/network errors must propagate; includeRaw only catches parsing errors.
        const raw = await llm.invoke(input, options);
        try {
          const text =
            typeof raw.content === "string"
              ? raw.content
              : raw.content
                  .filter((block) => block.type === "text")
                  .map((block) => block.text)
                  .join("");
          const tool = raw.tool_calls?.find((call) => call.name === name);
          const value =
            !native && tool
              ? tool.args
              : JSON.parse(
                  text.replace(
                    /^\s*\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60\s*$/g,
                    "",
                  ),
                );
          const result = validator.validate(value);
          if (!result.valid)
            throw new Error(
              "Structured output failed JSON Schema validation: " +
                JSON.stringify(result.errors),
            );
          let parsed = value as T;
          if ("parseAsync" in schema && typeof schema.parseAsync === "function")
            parsed = await schema.parseAsync(value);
          else if (
            "~standard" in schema &&
            typeof schema["~standard"]?.validate === "function"
          ) {
            const checked = await schema["~standard"].validate(value);
            if (checked.issues)
              throw new Error("Structured output failed schema validation");
            parsed = checked.value;
          }
          return config.includeRaw
            ? { raw, parsed, parsing_error: null }
            : parsed;
        } catch (error) {
          if (config.includeRaw)
            return { raw, parsed: null, parsing_error: error };
          throw error;
        }
      },
    );
  }
  private payload(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    stream: boolean,
  ): RecordValue {
    const behavior = getModelBehavior(this.model);
    const formatted = messages.map(cloudflareMessage);
    if (options.schemaInstruction) {
      if (
        formatted[0]?.role === "system" &&
        typeof formatted[0].content === "string"
      )
        formatted[0] = {
          ...formatted[0],
          content: formatted[0].content + "\n\n" + options.schemaInstruction,
        };
      else
        formatted.unshift(
          cloudflareMessage(new SystemMessage(options.schemaInstruction)),
        );
    }
    if (behavior.embedToolCallsInContent)
      for (const message of formatted)
        if (message.tool_calls?.length) {
          const call = message.tool_calls[0];
          message.content = JSON.stringify({
            name: call.function.name,
            parameters: JSON.parse(call.function.arguments),
          });
        }
    if (!behavior.embedToolCallsInContent)
      for (const message of formatted)
        if (message.function_call) message.content = "";
    const result: RecordValue = {
      ...this.params.modelKwargs,
      ...options.modelKwargs,
      messages: formatted,
      stream,
    };
    const maxTokens = options.max_tokens ?? this.params.maxTokens;
    const temperature = options.temperature ?? this.params.temperature;
    if (maxTokens !== undefined) result.max_tokens = maxTokens;
    if (temperature !== undefined) result.temperature = temperature;
    if (options.stop) result.stop = options.stop;
    if (stream && this.params.endpointFormat === "openai_compatible")
      result.stream_options = { include_usage: true, ...result.stream_options };
    if (options.tools) result.tools = options.tools;
    if (options.tool_choice) {
      const choice =
        options.tool_choice === "any" ? "required" : options.tool_choice;
      result.tool_choice =
        typeof choice === "string" &&
        !["auto", "required", "none"].includes(choice)
          ? { type: "function", function: { name: choice } }
          : choice;
    }
    if (options.response_format) {
      const format = options.response_format;
      const schema = format.json_schema?.schema ?? format.json_schema;
      if (behavior.responseFormatParam === "guided_json")
        result.guided_json = format.type === "json_schema" ? schema : {};
      else
        result.response_format =
          format.type === "json_schema"
            ? { type: "json_schema", json_schema: schema }
            : format;
    }
    for (const key of behavior.unsupportedParams) delete result[key];
    return result;
  }
  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    const transportResult = await this.caller.callWithOptions(
      { signal: options.signal },
      () =>
        this.transport.runDetailed(
          this.model,
          this.payload(messages, options, false),
          options.signal,
        ),
    );
    const raw = transportResult.data as RecordValue;
    const choice = raw.choices?.[0];
    const response = choice?.message ?? raw;
    if (response.refusal) throw new Error("Workers AI refused the response");
    const tools: NonNullable<AIMessage["tool_calls"]> = [];
    const invalid: NonNullable<AIMessage["invalid_tool_calls"]> = [];
    for (const call of response.tool_calls ?? []) {
      const fn = call.function ?? call;
      try {
        tools.push({
          id: call.id ?? crypto.randomUUID(),
          name: fn.name,
          args:
            typeof fn.arguments === "string"
              ? JSON.parse(fn.arguments)
              : (fn.arguments ?? fn.parameters ?? {}),
          type: "tool_call",
        });
      } catch {
        invalid.push({
          id: call.id,
          name: fn.name,
          args: fn.arguments,
          error: "Invalid JSON tool arguments",
          type: "invalid_tool_call",
        });
      }
    }
    let content = response.content ?? response.response ?? "";
    if (content && typeof content === "object" && !Array.isArray(content))
      content = JSON.stringify(content);
    if (typeof content === "string" && !tools.length && !invalid.length) {
      try {
        const value = JSON.parse(content);
        const candidates =
          value?.tool_calls ??
          value?.result?.tool_calls ??
          (Array.isArray(value)
            ? value
            : value?.name && ("arguments" in value || "parameters" in value)
              ? [value]
              : []);
        for (const call of candidates) {
          const fn = call.function ?? call;
          const args = fn.arguments ?? fn.parameters;
          if (typeof fn.name === "string" && args !== undefined)
            tools.push({
              id: call.id ?? crypto.randomUUID(),
              name: fn.name,
              args: typeof args === "string" ? JSON.parse(args) : args,
              type: "tool_call",
            });
        }
      } catch {
        /* Ordinary JSON/text is not a tool declaration. */
      }
    }
    const behavior = getModelBehavior(this.model);
    if (!tools.length && behavior.unsupportedParams.includes("tool_choice")) {
      const choice = options.tool_choice;
      const names = (options.tools ?? [])
        .map((tool) => tool.function?.name)
        .filter(Boolean);
      const forced =
        typeof choice === "object"
          ? choice.function?.name
          : ["any", "required"].includes(String(choice)) && names.length === 1
            ? names[0]
            : names.includes(choice)
              ? choice
              : undefined;
      if (forced && typeof content === "string") {
        try {
          let value = JSON.parse(
            content
              .trim()
              .replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g, ""),
          );
          if (Array.isArray(value) && value.length === 1) value = value[0];
          if (value && typeof value === "object" && !Array.isArray(value)) {
            tools.push({
              id: crypto.randomUUID(),
              name: forced,
              args: value,
              type: "tool_call",
            });
            content = "";
          }
        } catch {
          /* Leave non-object answers unchanged. */
        }
      }
    }
    const reasoning = response.reasoning_content || response.reasoning;
    if (reasoning && typeof reasoning === "string")
      content = [
        { type: "thinking", thinking: reasoning },
        ...(typeof content === "string" && content
          ? [{ type: "text", text: content }]
          : Array.isArray(content)
            ? content
            : []),
      ];
    const message = new AIMessage({
      content,
      tool_calls: tools,
      invalid_tool_calls: invalid,
      additional_kwargs: {
        ...(typeof response.reasoning === "string"
          ? { reasoning: response.reasoning }
          : {}),
        ...(typeof response.reasoning_content === "string"
          ? { reasoning_content: response.reasoning_content }
          : {}),
      },
      usage_metadata: usageMetadata(raw.usage),
      response_metadata: {
        ...transportResult.metadata,
        finish_reason: choice?.finish_reason,
      },
    });
    return {
      generations: [
        { text: typeof content === "string" ? content : "", message },
      ],
      llmOutput: { usage: raw.usage },
    };
  }
  async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    const transportResult = await this.caller.callWithOptions(
      { signal: options.signal },
      () =>
        this.transport.runDetailed(
          this.model,
          this.payload(messages, options, true),
          options.signal,
        ),
    );
    const stream = transportResult.data;
    if (!stream || typeof (stream as ReadableStream).getReader !== "function")
      throw new Error("Workers AI did not return a readable stream");
    let metadata: RecordValue = { ...transportResult.metadata };
    const streamToolIds = new Map<number, string>();
    let aggregateUsage: RecordValue | undefined;
    let deltaUsage: RecordValue | undefined;
    for await (const event of events(
      stream as ReadableStream<Uint8Array>,
      options.signal,
    )) {
      if (event.error) throw new Error("Workers AI stream failed");
      if (event.model)
        metadata = { ...metadata, ...responseModelMetadata(this.model, event) };
      if (event.usage) {
        if (
          this.params.endpointFormat === "openai_compatible" ||
          (!event.choices && event.response === "") ||
          (Array.isArray(event.choices) && event.choices.length === 0)
        )
          aggregateUsage = event.usage;
        else {
          deltaUsage ??= {
            prompt_tokens: 0,
            completion_tokens: 0,
            total_tokens: 0,
          };
          deltaUsage.prompt_tokens +=
            event.usage.prompt_tokens ?? event.usage.input_tokens ?? 0;
          deltaUsage.completion_tokens +=
            event.usage.completion_tokens ?? event.usage.output_tokens ?? 0;
          deltaUsage.total_tokens +=
            event.usage.total_tokens ??
            (event.usage.prompt_tokens ?? event.usage.input_tokens ?? 0) +
              (event.usage.completion_tokens ?? event.usage.output_tokens ?? 0);
        }
      }
      const choice = event.choices?.[0];
      const delta = choice?.delta ?? event;
      if (delta.refusal) throw new Error("Workers AI refused the response");
      const content = delta.content ?? delta.response ?? "";
      const chunk = new ChatGenerationChunk({
        text: typeof content === "string" ? content : "",
        message: new AIMessageChunk({
          content,
          additional_kwargs: {
            ...(delta.reasoning ? { reasoning: delta.reasoning } : {}),
            ...(delta.reasoning_content
              ? { reasoning_content: delta.reasoning_content }
              : {}),
          },
          tool_call_chunks: delta.tool_calls?.map(
            (tool: RecordValue, position: number) => {
              const index = tool.index ?? position;
              const id =
                tool.id ?? streamToolIds.get(index) ?? crypto.randomUUID();
              const first = !streamToolIds.has(index);
              streamToolIds.set(index, id);
              const argumentsValue =
                tool.function?.arguments ?? tool.arguments ?? tool.parameters;
              return {
                id: first ? id : undefined,
                index,
                name: tool.function?.name ?? tool.name,
                args:
                  typeof argumentsValue === "object"
                    ? JSON.stringify(argumentsValue)
                    : argumentsValue,
                type: "tool_call_chunk" as const,
              };
            },
          ),
          response_metadata: choice?.finish_reason
            ? { finish_reason: choice.finish_reason }
            : {},
        }),
      });
      yield chunk;
      if (chunk.text) await runManager?.handleLLMNewToken(chunk.text);
    }
    yield new ChatGenerationChunk({
      text: "",
      message: new AIMessageChunk({
        content: "",
        usage_metadata: usageMetadata(aggregateUsage ?? deltaUsage),
        response_metadata: metadata,
      }),
    });
  }
}
