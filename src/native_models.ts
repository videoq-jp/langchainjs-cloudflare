import {
  BaseChatModel,
  type BaseChatModelCallOptions,
  type BaseChatModelParams,
  type BindToolsInput,
} from "@langchain/core/language_models/chat_models";
import type {
  BaseLanguageModelInput,
  StructuredOutputMethodOptions,
} from "@langchain/core/language_models/base";
import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
} from "@langchain/core/messages";
import { RunnableLambda, type Runnable } from "@langchain/core/runnables";
import type { ChatResult } from "@langchain/core/outputs";
import { toJsonSchema, Validator } from "@langchain/core/utils/json_schema";
import type { SerializableSchema } from "@langchain/core/utils/standard_schema";
import type { ZodV3Like, ZodV4Like } from "@langchain/core/utils/types";
import { WorkersAITransport, type CloudflareConnection } from "./transport.js";
import { withAbort } from "./async.js";
type Json = Record<string, any>;
export type NativeMedia = string | { content_type: string; base64: string };
export interface NativeInput {
  state?: unknown;
  images?: NativeMedia[];
  audio?: NativeMedia[];
  videos?: NativeMedia[];
  reference_date?: string;
  options?: Json;
}
export interface NativeCallOptions extends BaseChatModelCallOptions {
  booleanThreshold?: number;
  response_format?: Json;
  nativeOutputTool?: Json;
  reference_date?: string;
  options?: Json;
}
export interface NativeStructuredOutputOptions<
  I extends boolean = false,
> extends StructuredOutputMethodOptions<I> {
  extractionModel?: CloudflareWorkersAIExtractionModel;
  decisionModel?: CloudflareWorkersAIDecisionModel;
  booleanThreshold?: number;
}
export interface NativeModelOptions
  extends BaseChatModelParams, CloudflareConnection {
  model?: string;
  timeoutMs?: number;
  booleanThreshold?: number;
  extractionModel?: CloudflareWorkersAIExtractionModel;
  decisionModel?: CloudflareWorkersAIDecisionModel;
}
interface NativeField {
  path: string[];
  key: string;
  spec: Json;
  choices?: Json;
}
/** Source: _structured_output.py. Reject unsupported schemas before invoking either stage. */
export function compileNativeSchema(document: Json): NativeField[] {
  const fields: NativeField[] = [];
  function visit(
    original: Json,
    path: string[],
    references: string[] = [],
    descriptions: string[] = [],
  ): void {
    let node = { ...original };
    const label = path.join(".") || document.title || "structured output";
    const unsupported = (reason: string): never => {
      throw new Error(`Unsupported native field ${label}: ${reason}`);
    };
    function resolve(): void {
      if (node.$ref) {
        const reference = node.$ref;
        if (
          typeof reference !== "string" ||
          !reference.startsWith("#/$defs/") ||
          references.includes(reference)
        )
          unsupported("external or recursive references");
        const name = reference
          .slice(8)
          .replaceAll("~1", "/")
          .replaceAll("~0", "~");
        if (!document.$defs?.[name]) unsupported("missing reference");
        node = { ...document.$defs[name], ...node };
        delete node.$ref;
        references = [...references, reference];
      }
    }
    resolve();
    if (node.description) descriptions = [...descriptions, node.description];
    let nullable = false;
    if (Array.isArray(node.type)) {
      const kinds = node.type.filter((kind: string) => kind !== "null");
      if (node.type.length !== 2 || kinds.length !== 1)
        unsupported("only one nullable type is supported");
      nullable = true;
      node.type = kinds[0];
    }
    if (node.anyOf) {
      const alternatives = node.anyOf.filter(
        (item: Json) => item.type !== "null",
      );
      if (node.anyOf.length !== 2 || alternatives.length !== 1)
        unsupported("only one nullable type is supported");
      nullable = true;
      const { anyOf: _anyOf, ...rest } = node;
      node = { ...alternatives[0], ...rest };
      resolve();
    }
    if (node.oneOf || node.allOf) unsupported("schema composition");
    const kind = node.type;
    if (kind === "object") {
      if (nullable)
        unsupported("optional objects require an explicit presence decision");
      if (
        !node.properties ||
        !Object.keys(node.properties).length ||
        (node.additionalProperties !== undefined &&
          node.additionalProperties !== false)
      )
        unsupported("empty objects or dynamic dictionaries");
      for (const [name, child] of Object.entries(node.properties))
        visit(child as Json, [...path, name], references, descriptions);
      return;
    }
    if (!path.length) unsupported("root must be an object");
    const spec: Json = {
      instructions: `Field ${label}. ${descriptions.join(" ")}`.trim(),
    };
    let choices: Json | undefined;
    if (node.enum || "const" in node || (kind === "boolean" && nullable)) {
      const values = [
        ...(node.enum ?? (kind === "boolean" ? [true, false] : [node.const])),
      ];
      if (nullable && !values.includes(null)) values.push(null);
      if (
        values.length < 2 ||
        values.some(
          (value) =>
            value !== null &&
            !["string", "number", "boolean"].includes(typeof value),
        )
      )
        unsupported("choices require at least two scalar alternatives");
      choices = Object.fromEntries(
        values.map((value, index) => ["c" + index, value]),
      );
      spec.type = "choice";
      spec.criteria = Object.fromEntries(
        Object.entries(choices).map(([key, value]) => [
          key,
          value === null
            ? "No applicable value is stated or determined"
            : JSON.stringify(value),
        ]),
      );
    } else if (kind === "boolean") spec.type = "noul";
    else if (kind === "integer" || kind === "number") {
      spec.type = "number";
      if (kind === "integer") spec.decimals = 0;
    } else if (kind === "string")
      spec.type =
        ({ date: "date", time: "time", "date-time": "datetime" } as Json)[
          node.format
        ] ?? "text";
    else if (kind === "array") {
      const item = node.items ?? {};
      if (
        item.type !== "string" ||
        ["$ref", "enum", "const", "anyOf", "format"].some(
          (key) => key in item,
        ) ||
        node.prefixItems
      )
        unsupported("only lists of plain strings are supported");
      spec.type = "list";
      spec.items = "text";
    } else unsupported(`type ${kind}`);
    fields.push({ path, key: "f" + fields.length, spec, choices });
  }
  visit(document, []);
  return fields;
}
export abstract class WorkersAINativeModel extends BaseChatModel<NativeCallOptions> {
  readonly model: string;
  readonly booleanThreshold: number;
  protected readonly transport: WorkersAITransport;
  constructor(
    readonly options: NativeModelOptions,
    defaultModel: string,
  ) {
    super(options);
    this.model = options.model ?? defaultModel;
    this.booleanThreshold = options.booleanThreshold ?? 0.5;
    if (
      !Number.isFinite(this.booleanThreshold) ||
      this.booleanThreshold < 0 ||
      this.booleanThreshold > 1
    )
      throw new Error("booleanThreshold must be between 0 and 1");
    this.transport = new WorkersAITransport(options);
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return this.constructor.name + "(" + this.model + ")";
  }
  _llmType() {
    return "cloudflare_workersai_native";
  }
  override get callKeys() {
    return [
      ...super.callKeys,
      "booleanThreshold",
      "response_format",
      "nativeOutputTool",
      "reference_date",
      "options",
    ];
  }
  protected async run(payload: Json, signal?: AbortSignal): Promise<Json> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 60000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const result = await withAbort(
      this.transport.run(
        this.model,
        Object.fromEntries(
          Object.entries(payload).filter(([, value]) => value !== undefined),
        ),
        combined,
      ),
      combined,
    );
    if (!result || typeof result !== "object" || Array.isArray(result))
      throw new Error("Invalid native model response");
    return result as Json;
  }
  override bindTools(
    tools: BindToolsInput[],
    kwargs?: Partial<NativeCallOptions>,
  ): Runnable<BaseLanguageModelInput, AIMessageChunk, NativeCallOptions> {
    if (kwargs?.response_format) {
      if (tools.length)
        throw new Error("Native models do not execute application tools");
      return this.withConfig(kwargs);
    }
    if (
      tools.length !== 1 ||
      !("type" in tools[0]) ||
      tools[0].type !== "function" ||
      typeof (tools[0] as Json).function !== "object"
    )
      throw new Error(
        "Native models require one declarative function schema, not executable tools",
      );
    const spec = (tools[0] as Json).function;
    const choice = kwargs?.tool_choice;
    if (
      choice &&
      !["any", "required", "auto", spec.name].includes(String(choice))
    )
      throw new Error("Unsupported native output tool choice");
    compileNativeSchema(spec.parameters);
    return this.withConfig({ ...kwargs, nativeOutputTool: spec });
  }
  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | Json,
    config?: NativeStructuredOutputOptions<false>,
  ): Runnable<BaseLanguageModelInput | NativeInput, T>;
  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | Json,
    config: NativeStructuredOutputOptions<true>,
  ): Runnable<
    BaseLanguageModelInput | NativeInput,
    { raw: any; parsed: T; parsing_error?: unknown }
  >;
  override withStructuredOutput<
    T extends Record<string, any> = Record<string, any>,
  >(
    schema: SerializableSchema<T> | ZodV3Like<T> | ZodV4Like<T> | Json,
    config: NativeStructuredOutputOptions<boolean> = {},
  ): Runnable<BaseLanguageModelInput | NativeInput, any> {
    if (config.strict)
      throw new Error(
        "Native output is validated locally; strict provider decoding is unavailable",
      );
    const threshold = config.booleanThreshold ?? this.booleanThreshold;
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
      throw new Error("booleanThreshold must be between 0 and 1");
    const document = toJsonSchema(schema) as Json;
    const fields = compileNativeSchema(document);
    const validator = new Validator(document);
    const extraction =
      this instanceof CloudflareWorkersAIExtractionModel
        ? this
        : (config.extractionModel ?? this.options.extractionModel);
    const decision =
      this instanceof CloudflareWorkersAIDecisionModel
        ? this
        : (config.decisionModel ?? this.options.decisionModel);
    const extractionFields = Object.fromEntries(
      fields
        .filter((field) => !["noul", "choice"].includes(field.spec.type))
        .map((field) => [field.key, field.spec]),
    );
    if (
      extraction &&
      !(extraction instanceof CloudflareWorkersAIExtractionModel)
    )
      throw new Error("Invalid extractionModel companion");
    if (decision && !(decision instanceof CloudflareWorkersAIDecisionModel))
      throw new Error("Invalid decisionModel companion");
    const questions = Object.fromEntries(
      fields
        .filter((field) => ["noul", "choice"].includes(field.spec.type))
        .map((field) => [field.key, field.spec]),
    );
    if (Object.keys(extractionFields).length && !extraction)
      throw new Error("Schema requires explicit extractionModel");
    if (Object.keys(questions).length && !decision)
      throw new Error("Schema requires explicit decisionModel");
    if (Object.keys(questions).length > 64)
      throw new Error("Clef supports at most 64 decision fields");
    return RunnableLambda.from(
      async (input: BaseLanguageModelInput | NativeInput, configOptions) => {
        const data: NativeInput =
          typeof input === "string"
            ? { state: input }
            : Array.isArray(input) || "toChatMessages" in input
              ? { state: JSON.stringify(input) }
              : (input as NativeInput);
        for (const key of Object.keys(data))
          if (
            ![
              "state",
              "images",
              "audio",
              "videos",
              "reference_date",
              "options",
            ].includes(key)
          )
            throw new Error("Unsupported native input key: " + key);
        if (
          Object.keys(extractionFields).length &&
          typeof (data.state ?? "") !== "string"
        )
          throw new Error("Clairic extraction requires string state");
        if (Object.keys(extractionFields).length && (data.audio || data.videos))
          throw new Error("Audio/video inputs require decision-only schema");
        if (
          !Object.keys(extractionFields).length &&
          (data.reference_date !== undefined || data.options !== undefined)
        )
          throw new Error("reference_date/options require extraction fields");
        const raw: Json = {};
        if (Object.keys(extractionFields).length)
          raw.extraction = await extraction!.extract(
            {
              state: (data.state as string) ?? "",
              fields: extractionFields,
              images: data.images,
              reference_date: data.reference_date,
              options: data.options,
            },
            configOptions?.signal,
          );
        if (Object.keys(questions).length)
          raw.decision = await decision!.evaluate(
            {
              state: data.state ?? "",
              questions,
              images: data.images,
              audio: data.audio,
              videos: data.videos,
            },
            configOptions?.signal,
          );
        try {
          for (const [stage, expected] of Object.entries({
            extraction: extractionFields,
            decision: questions,
          }))
            if (Object.keys(expected).length) {
              if (raw[stage].truncated)
                throw new Error("Native input was truncated");
              if (
                !raw[stage].answers ||
                Object.keys(raw[stage].answers).sort().join(",") !==
                  Object.keys(expected).sort().join(",")
              )
                throw new Error("Native answer IDs do not match schema");
            }
          const values: Json = Object.create(null);
          for (const field of fields) {
            const kind = field.spec.type;
            const answer =
              raw[["noul", "choice"].includes(kind) ? "decision" : "extraction"]
                .answers[field.key];
            if (answer.type !== kind)
              throw new Error("Wrong native answer type");
            let value: unknown;
            if (kind === "noul") {
              if (
                typeof answer.noul !== "number" ||
                !Number.isFinite(answer.noul) ||
                answer.noul < 0 ||
                answer.noul > 1
              )
                throw new Error("Invalid native boolean probability");
              value = answer.noul > threshold;
            } else if (field.choices) {
              if (!Object.hasOwn(field.choices, answer.choice))
                throw new Error("Unknown native choice");
              value = field.choices[answer.choice];
            } else value = answer.value;
            let target = values;
            for (const part of field.path.slice(0, -1)) {
              if (!Object.hasOwn(target, part))
                Object.defineProperty(target, part, {
                  value: Object.create(null),
                  enumerable: true,
                  writable: true,
                });
              target = target[part];
            }
            Object.defineProperty(target, field.path.at(-1)!, {
              value,
              enumerable: true,
              writable: true,
            });
          }
          const validation = validator.validate(values);
          if (!validation.valid)
            throw new Error(
              "Native output failed schema validation: " +
                JSON.stringify(validation.errors),
            );
          let parsed = values as T;
          if ("parseAsync" in schema && typeof schema.parseAsync === "function")
            parsed = await schema.parseAsync(values);
          else if (
            "~standard" in schema &&
            typeof schema["~standard"]?.validate === "function"
          ) {
            const result = await schema["~standard"].validate(values);
            if (result.issues)
              throw new Error("Native schema validation failed");
            parsed = result.value;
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
  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    if (options.stop)
      throw new Error("Native models do not support stop sequences");
    const spec = options.nativeOutputTool;
    const format = options.response_format;
    if (!spec && format?.type !== "json_schema")
      throw new Error("Native chat requires a structured output schema");
    if (format?.json_schema?.strict)
      throw new Error("Native models cannot enforce strict provider decoding");
    let schema =
      spec?.parameters ?? format?.json_schema?.schema ?? format?.json_schema;
    const instructions: string[] = [],
      sources: { role: string; text: string }[] = [],
      images: NativeMedia[] = [];
    const outputIds = new Set<string>();
    for (const message of messages) {
      if (message.type === "ai" && (message as AIMessage).tool_calls?.length) {
        const calls = (message as AIMessage).tool_calls!;
        if (!spec || calls.some((call) => call.name !== spec.name))
          throw new Error(
            "Native models do not consume application tool histories",
          );
        for (const call of calls) if (call.id) outputIds.add(call.id);
        instructions.push(
          "Previous structured answer: " + JSON.stringify(calls),
        );
        continue;
      }
      if (message.type === "tool" || message.type === "function") {
        const id = (message as unknown as { tool_call_id?: string })
          .tool_call_id;
        if (!id || !outputIds.has(id))
          throw new Error(
            "Native models do not consume application tool histories",
          );
        instructions.push(
          "Structured-output validation feedback: " + String(message.content),
        );
        continue;
      }
      const texts: string[] = [];
      for (const block of typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content) {
        if (block.type === "text") texts.push(String(block.text));
        else if (block.type === "image_url" && message.type === "human") {
          const url =
            typeof block.image_url === "string"
              ? block.image_url
              : (block.image_url as Json).url;
          if (
            typeof url !== "string" ||
            !url.startsWith("data:image/") ||
            !url.includes(";base64,")
          )
            throw new Error("Native images must be embedded data URLs");
          images.push(url);
        } else throw new Error("Unsupported native message content");
      }
      const role =
        message.type === "generic"
          ? (message as unknown as { role: string }).role
          : message.type;
      if (role === "system" || role === "developer")
        instructions.push(texts.join("\n"));
      else
        sources.push({
          role:
            message.type === "human"
              ? "user"
              : message.type === "ai"
                ? "assistant"
                : message.type,
          text: texts.join("\n"),
        });
    }
    if (instructions.length)
      schema = {
        ...schema,
        description: [schema.description ?? "", ...instructions].join("\n"),
      };
    if (
      !sources
        .map((source) => source.text)
        .join("")
        .trim() &&
      !images.length
    )
      throw new Error("Native input requires source text or images");
    const result = await this.withStructuredOutput(schema, {
      includeRaw: true,
      booleanThreshold: options.booleanThreshold,
    }).invoke(
      {
        state:
          sources.length === 1
            ? sources[0].text
            : sources
                .map((source) => source.role + ": " + source.text)
                .join("\n\n"),
        ...(images.length ? { images } : {}),
        ...(options.reference_date
          ? { reference_date: options.reference_date }
          : {}),
        ...(options.options ? { options: options.options } : {}),
      } as any,
      { signal: options.signal },
    );
    if (result.parsing_error) throw result.parsing_error;
    const usage = Object.values(result.raw as Json).reduce(
      (total: Json, stage: any) => ({
        input: total.input + (stage.usage?.input_tokens ?? 0),
        output: total.output + (stage.usage?.output_tokens ?? 0),
      }),
      { input: 0, output: 0 },
    );
    const text = spec ? "" : JSON.stringify(result.parsed);
    const message = new AIMessage({
      content: text,
      tool_calls: spec
        ? [
            {
              name: spec.name,
              args: result.parsed,
              id: "native_" + crypto.randomUUID(),
              type: "tool_call",
            },
          ]
        : [],
      response_metadata: { model_name: this.model, native: result.raw },
      usage_metadata: {
        input_tokens: usage.input,
        output_tokens: usage.output,
        total_tokens: usage.input + usage.output,
      },
    });
    return { generations: [{ text, message }] };
  }
}
export interface DecisionInput {
  state: unknown;
  questions: Json;
  images?: NativeMedia[];
  audio?: NativeMedia[];
  videos?: NativeMedia[];
}
export class CloudflareWorkersAIDecisionModel extends WorkersAINativeModel {
  constructor(options: NativeModelOptions = {}) {
    super(options, "@cf/cloudflare/clef");
    if (
      ![
        "@cf/cloudflare/clef",
        "@cf/cloudflare/clef-flash",
        "@cf/cloudflare/clef-omni",
      ].includes(this.model)
    )
      throw new Error("Unsupported decision model");
  }
  async evaluate(input: DecisionInput, signal?: AbortSignal): Promise<Json> {
    if (
      (input.audio || input.videos) &&
      this.model !== "@cf/cloudflare/clef-omni"
    )
      throw new Error("Audio and video require clef-omni");
    return this.run(
      {
        model: this.model.split("/").at(-1),
        state: input.state,
        questions: input.questions,
        images: input.images,
        audio: input.audio,
        videos: input.videos,
      },
      signal,
    );
  }
}
export interface ExtractionInput {
  state?: string;
  fields: Json;
  images?: NativeMedia[];
  reference_date?: string;
  options?: Json;
}
export class CloudflareWorkersAIExtractionModel extends WorkersAINativeModel {
  constructor(options: NativeModelOptions = {}) {
    super(options, "@cf/cloudflare/clairic");
    if (this.model !== "@cf/cloudflare/clairic")
      throw new Error("Unsupported extraction model");
  }
  async extract(input: ExtractionInput, signal?: AbortSignal): Promise<Json> {
    return this.run(
      {
        model: "clairic",
        state: input.state ?? "",
        fields: input.fields,
        images: input.images,
        reference_date: input.reference_date,
        options: input.options,
      },
      signal,
    );
  }
}
