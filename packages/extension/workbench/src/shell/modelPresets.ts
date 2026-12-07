export type ModelPresetId =
    | 'deepseek'
    | 'openai'
    | 'openrouter'
    | 'siliconflow'
    | 'dashscope'
    | 'ollama'
    | 'custom';

export type ModelPreset = Readonly<{
    id: ModelPresetId;
    label: string;
    baseUrl: string;
    defaultModel: string;
    apiKeyPlaceholder: string;
    helper?: string;
}>;

export const MODEL_PRESETS: readonly ModelPreset[] = Object.freeze([
    Object.freeze({
        id: 'deepseek',
        label: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        defaultModel: 'deepseek-chat',
        apiKeyPlaceholder: 'sk-...',
    }),
    Object.freeze({
        id: 'openai',
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-4.1-mini',
        apiKeyPlaceholder: 'sk-...',
    }),
    Object.freeze({
        id: 'openrouter',
        label: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        defaultModel: 'openai/gpt-4.1-mini',
        apiKeyPlaceholder: 'sk-or-v1-...',
    }),
    Object.freeze({
        id: 'siliconflow',
        label: 'SiliconFlow',
        baseUrl: 'https://api.siliconflow.cn/v1',
        defaultModel: 'deepseek-ai/DeepSeek-V3',
        apiKeyPlaceholder: 'sk-...',
    }),
    Object.freeze({
        id: 'dashscope',
        label: 'Alibaba Bailian (DashScope)',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        defaultModel: 'qwen-plus',
        apiKeyPlaceholder: 'sk-...',
    }),
    Object.freeze({
        id: 'ollama',
        label: 'Ollama (Local)',
        baseUrl: 'http://127.0.0.1:11434/v1',
        defaultModel: 'qwen2.5:14b',
        apiKeyPlaceholder: 'ollama',
        helper: 'Local Ollama accepts any non-empty API key value, such as "ollama".',
    }),
    Object.freeze({
        id: 'custom',
        label: 'Custom (OpenAI-compatible)',
        baseUrl: '',
        defaultModel: '',
        apiKeyPlaceholder: 'sk-...',
    }),
]);

const normalizeUrl = (value: string): string => value.trim().replace(/\/+$/u, '').toLowerCase();

export const findModelPreset = (id: ModelPresetId): ModelPreset =>
    MODEL_PRESETS.find((preset) => preset.id === id) ?? MODEL_PRESETS[MODEL_PRESETS.length - 1];

export const detectModelPresetId = (baseUrl: string): ModelPresetId => {
    const normalized = normalizeUrl(baseUrl);
    if (!normalized) {return 'custom';}
    const matched = MODEL_PRESETS.find((preset) => preset.baseUrl && normalizeUrl(preset.baseUrl) === normalized);
    return matched ? matched.id : 'custom';
};
