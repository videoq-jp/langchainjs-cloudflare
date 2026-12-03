/** Source: upstream chat_models.py MODEL_BEHAVIORS (order is significant). */
export interface ModelBehavior {
  embedToolCallsInContent: boolean;
  unsupportedParams: readonly string[];
  supportsReasoningContent: boolean;
  useJsonObjectForStructuredOutput: boolean;
  jsonSchemaMode: "json_object" | "guided_json" | "json_schema_rf";
  responseFormatParam: "response_format" | "guided_json";
}
const defaults: ModelBehavior = {
  embedToolCallsInContent: false,
  unsupportedParams: [],
  supportsReasoningContent: false,
  useJsonObjectForStructuredOutput: false,
  jsonSchemaMode: "json_object",
  responseFormatParam: "response_format",
};
const reasoning = { supportsReasoningContent: true };
const registry: [string, Partial<ModelBehavior>][] = [
  ["glm-5.3", reasoning],
  [
    "glm",
    { ...reasoning, unsupportedParams: ["max_tokens", "repetition_penalty"] },
  ],
  ["gemma", { ...reasoning, useJsonObjectForStructuredOutput: true }],
  [
    "gpt-oss",
    {
      ...reasoning,
      useJsonObjectForStructuredOutput: true,
      jsonSchemaMode: "json_schema_rf",
    },
  ],
  ["deepseek", reasoning],
  ["inkling", { ...reasoning, unsupportedParams: ["tool_choice"] }],
  ["kimi", reasoning],
  ["llama", { embedToolCallsInContent: true }],
  [
    "mistral",
    {
      unsupportedParams: ["tool_choice"],
      responseFormatParam: "guided_json",
      useJsonObjectForStructuredOutput: true,
    },
  ],
  ["nemotron", reasoning],
  ["qwen", reasoning],
];
export function getModelBehavior(model: string): ModelBehavior {
  const name = model.toLowerCase();
  const entry =
    name.startsWith("dynamic/") || name === "cloudflare/auto"
      ? undefined
      : registry.find(([family]) => name.includes(family));
  return { ...defaults, ...entry?.[1] };
}
