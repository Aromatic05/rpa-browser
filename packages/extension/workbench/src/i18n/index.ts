import {enMessages, type MessageKey} from './locales/en.js';
import {zhCnMessages} from './locales/zh-CN.js';
import {detectBrowserLocale, resolveLocale} from './store.js';
import type {MessageParams, UiLocale, UiLocalePreference} from './types.js';

export type {MessageKey} from './locales/en.js';
export type {MessageParams, UiLocale, UiLocalePreference, WorkbenchLocaleStore} from './types.js';
export {
    UI_LOCALE_STORAGE_KEY,
    createChromeWorkbenchLocaleStore,
    createMemoryWorkbenchLocaleStore,
    detectBrowserLocale,
    normalizeLocalePreference,
    resolveLocale,
} from './store.js';

const CATALOGS: Readonly<Record<UiLocale, Readonly<Record<MessageKey, string>>>> = Object.freeze({
    en: enMessages,
    'zh-CN': zhCnMessages,
});

// Exact English -> Chinese phrase index derived from the canonical catalogs plus
// shared secondary phrases used by common primitives (buttons, status lines,
// authoring/interaction cards). Never uses fragile regex rewriting.
const SUPPLEMENTAL_ZH_PHRASES: Readonly<Record<string, string>> = Object.freeze({
    'Approval needed': '需要确认',
    Approve: '允许',
    Deny: '拒绝',
    Details: '详情',
    'Hide details': '收起详情',
    'Reason (required)': '拒绝原因（必填）',
    'Requested alternative (optional)': '希望采用的替代方案（可选）',
    'Reason is required.': '必须填写拒绝原因。',
    'Submit Denial': '提交拒绝',
    Question: '需要补充信息',
    'Submit Answer': '提交回答',
    'Choose one of the allowed options.': '请选择一个可用选项。',
    'This field is required.': '此项必填。',
    'Enter a number.': '请输入数字。',
    'Enter a valid date.': '请输入有效日期。',
    'Recovery decision': '选择恢复方式',
    'Choose Recovery': '采用此恢复方式',
    'End task as failed': '结束任务并标记失败',
    'Manual control needed': '需要人工接管',
    'Take Over': '接管操作',
    'Return Control': '交还控制权',
    'You are in control': '当前由你操作',
    'Teaching in progress': '正在教学',
    'Teaching interrupted': '教学已中断',
    'Annotating in progress': '正在标注',
    'Stop & Review': '停止并检查',
    'Save Procedure': '保存流程',
    'Save Recovery': '保存恢复流程',
    'Save Demonstration': '保存演示',
    'Start Teaching': '开始教学',
    'Open Annotator': '打开标注器',
    'Reopen Annotator': '重新打开标注器',
    'Discard & Close': '丢弃并关闭',
    'Close Activity': '关闭活动',
    'Page Knowledge': '页面知识',
    'Page Knowledge saved': '页面知识已保存',
    'Save Automation': '保存为自动化',
    'Run it': '立即运行',
    'Open in Library': '在资源库中打开',
    'New Task': '新建任务',
    'Task completed': '任务已完成',
    'Task failed': '任务失败',
    'Task stopped': '任务已停止',
    'Task interrupted': '任务已中断',
    'The task finished successfully.': '任务已成功完成。',
    'The task failed.': '任务失败。',
    'You stopped this task.': '你已停止此任务。',
    'Use letters, numbers, dots, underscores, or hyphens; spaces are not allowed.': '名称只能包含字母、数字、点、下划线或连字符，不能包含空格。',
    'Show Quick Open': '快速打开',
    'Open Settings': '打开设置',
    'Toggle Panel': '展开/收起工作台',
    'New Chat': '新建对话',
    'Save Script': '保存脚本',
    'Run Script': '运行脚本',
    'Toggle Breakpoint': '切换断点',
    'Find in Script': '在脚本中查找',
    'Replace in Script': '在脚本中替换',
    'Go to Definition': '跳转到定义',
    'Find References': '查找引用',
    'Rename Symbol': '重命名符号',
    'Close Document': '关闭文档',
    'Switch Recent Document': '切换最近文档',
    'Navigation': '导航',
    'Editing': '编辑',
    'Debugging': '调试',
    'Workbench': '工作台',
});

const PHRASE_MAP_ZH: ReadonlyMap<string, string> = (() => {
    const map = new Map<string, string>();
    for (const key of Object.keys(enMessages) as MessageKey[]) {
        const enValue = enMessages[key];
        if (!enValue.includes('{')) {
            map.set(enValue, zhCnMessages[key]);
        }
    }
    for (const [enValue, zhValue] of Object.entries(SUPPLEMENTAL_ZH_PHRASES)) {
        map.set(enValue, zhValue);
    }
    return map;
})();

let activePreference: UiLocalePreference = 'en';
let activeLocale: UiLocale = 'en';
const listeners = new Set<(locale: UiLocale) => void>();

const notify = (next: UiLocale): void => {
    for (const listener of listeners) {listener(next);}
};

export const getLocale = (): UiLocale => activeLocale;

export const getLocalePreference = (): UiLocalePreference => activePreference;

export const setLocale = (locale: UiLocale): void => {
    const changed = activeLocale !== locale || activePreference !== locale;
    activePreference = locale;
    activeLocale = locale;
    if (changed) {notify(activeLocale);}
};

export const setLocalePreference = (
    preference: UiLocalePreference,
    detected: UiLocale = detectBrowserLocale(),
): UiLocale => {
    const resolved = resolveLocale(preference, detected);
    const changed = activeLocale !== resolved || activePreference !== preference;
    activePreference = preference;
    activeLocale = resolved;
    if (changed) {notify(activeLocale);}
    return activeLocale;
};

export const subscribeLocale = (listener: (locale: UiLocale) => void): (() => void) => {
    listeners.add(listener);
    return () => {listeners.delete(listener);};
};

export const formatMessage = (template: string, params?: MessageParams): string => {
    if (!params) {return template;}
    return template.replace(/\{([a-zA-Z0-9_]+)\}/gu, (token, name: string) =>
        Object.hasOwn(params, name) ? String(params[name]) : token);
};

export const t = (
    key: MessageKey,
    params?: MessageParams,
    locale: UiLocale = activeLocale,
): string => formatMessage(CATALOGS[locale][key], params);

export const translatePhrase = (source: string, locale: UiLocale = activeLocale): string => {
    if (locale === 'en' || source.length === 0) {return source;}
    return PHRASE_MAP_ZH.get(source) ?? source;
};
