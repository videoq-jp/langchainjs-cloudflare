import type { Runnable } from '@langchain/core/runnables';
import type { BaseLanguageModelInput } from '@langchain/core/language_models/base';
import { BaseChatModel, type BaseChatModelCallOptions, type BaseChatModelParams, type BindToolsInput } from '@langchain/core/language_models/chat_models';
import { AIMessage, AIMessageChunk, type BaseMessage, type UsageMetadata } from '@langchain/core/messages';
import { ChatGenerationChunk, type ChatResult } from '@langchain/core/outputs';
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import { WorkersAITransport, type CloudflareConnection } from './transport.js';
import { getModelBehavior } from './model-behavior.js';

type RecordValue = Record<string, any>;
export interface ChatCloudflareWorkersAICallOptions extends BaseChatModelCallOptions {
  tools?: RecordValue[];
  response_format?: RecordValue;
  max_tokens?: number;
  temperature?: number;
  modelKwargs?: RecordValue;
}
export interface ChatCloudflareWorkersAIParams extends BaseChatModelParams, CloudflareConnection {
  model: string;
  temperature?: number;
  maxTokens?: number;
  modelKwargs?: RecordValue;
}
function usageMetadata(usage: RecordValue | undefined): UsageMetadata | undefined {
  if (!usage) return undefined;
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (typeof input !== 'number' || typeof output !== 'number') return undefined;
  return { input_tokens: input, output_tokens: output, total_tokens: usage.total_tokens ?? input + output };
}
export function cloudflareMessage(message: BaseMessage): RecordValue {
  const kind = message.type;
  const role = kind === 'human' ? 'user' : kind === 'ai' ? 'assistant' : kind;
  const result: RecordValue = { role, content: message.content };
  if (message.name) result.name = message.name;
  if (kind === 'tool') result.tool_call_id = (message as unknown as { tool_call_id: string }).tool_call_id;
  if (kind === 'ai') {
    const ai = message as AIMessage;
    if (ai.tool_calls?.length) result.tool_calls = ai.tool_calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }));
    for (const key of ['reasoning', 'reasoning_content']) if (typeof ai.additional_kwargs[key] === 'string') result[key] = ai.additional_kwargs[key];
  }
  return result;
}
async function* events(stream: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<RecordValue> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];
  const parse = (value: string): RecordValue | null => value === '[DONE]' ? null : JSON.parse(value);
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (done && buffer && !buffer.endsWith('\n')) buffer += '\n';
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, ''); buffer = buffer.slice(newline + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        else if (line === '' && data.length) { const event = parse(data.join('\n')); data = []; if (!event) return; yield event; }
      }
      if (done) { if (data.length) { const event = parse(data.join('\n')); if (event) yield event; } return; }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
/** Native Workers AI model; deliberately independent of ChatOpenAI internals. */
export class ChatCloudflareWorkersAI extends BaseChatModel<ChatCloudflareWorkersAICallOptions> {
  static lc_name() { return 'ChatCloudflareWorkersAI'; }
  readonly model: string;
  private readonly params: ChatCloudflareWorkersAIParams;
  private readonly transport: WorkersAITransport;
  constructor(params: ChatCloudflareWorkersAIParams) { super(params); this.params = params; this.model = params.model; this.transport = new WorkersAITransport(params); }
  _llmType() { return 'cloudflare_workersai'; }
  override get callKeys() { return [...super.callKeys, 'tools', 'response_format', 'max_tokens', 'temperature', 'modelKwargs']; }
  override bindTools(tools: BindToolsInput[], kwargs?: Partial<ChatCloudflareWorkersAICallOptions>): Runnable<BaseLanguageModelInput, AIMessageChunk, ChatCloudflareWorkersAICallOptions> { return this.withConfig({ ...kwargs, tools: tools.map(tool => convertToOpenAITool(tool)) }); }
  private payload(messages: BaseMessage[], options: this['ParsedCallOptions'], stream: boolean): RecordValue {
    const behavior = getModelBehavior(this.model);
    const formatted = messages.map(cloudflareMessage);
    if (behavior.embedToolCallsInContent) for (const message of formatted) if (message.tool_calls?.length) {
      message.content = JSON.stringify(message.tool_calls.map((call: RecordValue) => ({ name: call.function.name, parameters: JSON.parse(call.function.arguments) })));
    }
    const result: RecordValue = { ...this.params.modelKwargs, ...options.modelKwargs, messages: formatted, stream };
    const maxTokens = options.max_tokens ?? this.params.maxTokens;
    const temperature = options.temperature ?? this.params.temperature;
    if (maxTokens !== undefined) result.max_tokens = maxTokens;
    if (temperature !== undefined) result.temperature = temperature;
    if (options.stop) result.stop = options.stop;
    if (options.tools) result.tools = options.tools;
    if (options.tool_choice) result.tool_choice = options.tool_choice === 'any' ? 'required' : options.tool_choice;
    if (options.response_format) {
      const format = options.response_format;
      const schema = format.json_schema?.schema ?? format.json_schema;
      if (behavior.responseFormatParam === 'guided_json') result.guided_json = format.type === 'json_schema' ? schema : {};
      else result.response_format = format.type === 'json_schema' ? { type: 'json_schema', json_schema: schema } : format;
    }
    for (const key of behavior.unsupportedParams) delete result[key];
    return result;
  }
  async _generate(messages: BaseMessage[], options: this['ParsedCallOptions']): Promise<ChatResult> {
    const raw = await this.caller.callWithOptions({ signal: options.signal }, () => this.transport.run(this.model, this.payload(messages, options, false), options.signal)) as RecordValue;
    const choice = raw.choices?.[0];
    const response = choice?.message ?? raw;
    if (response.refusal) throw new Error('Workers AI refused the response');
    const tools: NonNullable<AIMessage['tool_calls']> = [];
    const invalid: NonNullable<AIMessage['invalid_tool_calls']> = [];
    for (const call of response.tool_calls ?? []) {
      const fn = call.function ?? call;
      try { tools.push({ id: call.id, name: fn.name, args: typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : fn.arguments ?? fn.parameters ?? {}, type: 'tool_call' }); }
      catch { invalid.push({ id: call.id, name: fn.name, args: fn.arguments, error: 'Invalid JSON tool arguments', type: 'invalid_tool_call' }); }
    }
    const content = response.content ?? response.response ?? '';
    const message = new AIMessage({ content, tool_calls: tools, invalid_tool_calls: invalid, additional_kwargs: { ...(typeof response.reasoning === 'string' ? { reasoning: response.reasoning } : {}), ...(typeof response.reasoning_content === 'string' ? { reasoning_content: response.reasoning_content } : {}) }, usage_metadata: usageMetadata(raw.usage), response_metadata: { model: raw.model ?? this.model, finish_reason: choice?.finish_reason } });
    return { generations: [{ text: typeof content === 'string' ? content : '', message }], llmOutput: { usage: raw.usage } };
  }
  async *_streamResponseChunks(messages: BaseMessage[], options: this['ParsedCallOptions'], runManager?: CallbackManagerForLLMRun): AsyncGenerator<ChatGenerationChunk> {
    const raw = await this.caller.callWithOptions({ signal: options.signal }, () => this.transport.run(this.model, this.payload(messages, options, true), options.signal));
    const stream = raw instanceof Response ? raw.body : raw;
    if (!stream || typeof (stream as ReadableStream).getReader !== 'function') throw new Error('Workers AI did not return a readable stream');
    for await (const event of events(stream as ReadableStream<Uint8Array>, options.signal)) {
      if (event.error) throw new Error('Workers AI stream failed');
      const choice = event.choices?.[0];
      const delta = choice?.delta ?? event;
      if (delta.refusal) throw new Error('Workers AI refused the response');
      const content = delta.content ?? delta.response ?? '';
      const chunk = new ChatGenerationChunk({ text: typeof content === 'string' ? content : '', message: new AIMessageChunk({ content, additional_kwargs: { ...(delta.reasoning ? { reasoning: delta.reasoning } : {}), ...(delta.reasoning_content ? { reasoning_content: delta.reasoning_content } : {}) }, tool_call_chunks: delta.tool_calls?.map((tool: RecordValue) => ({ id: tool.id, index: tool.index, name: tool.function?.name, args: tool.function?.arguments, type: 'tool_call_chunk' })), usage_metadata: !event.choices ? usageMetadata(event.usage) : undefined, response_metadata: { ...(choice?.finish_reason ? { finish_reason: choice.finish_reason } : {}) } }) });
      yield chunk;
      if (chunk.text) await runManager?.handleLLMNewToken(chunk.text);
    }
  }
}
