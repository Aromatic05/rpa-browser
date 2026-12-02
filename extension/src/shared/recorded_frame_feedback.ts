const issues = {
    missing: 'The recorded embedded page could not be found.',
    ambiguous: 'More than one embedded page matches the recording.',
    changed: 'The recorded embedded page has changed its source.',
    unsupported: 'The recording does not identify this embedded page safely. Record the action again.',
} as const;

export type RecordedFrameIssue = keyof typeof issues;

const issuesZh: Record<RecordedFrameIssue, string> = {
    missing: '找不到录制时的嵌入页面。',
    ambiguous: '有多个嵌入页面与录制匹配，请检查当前页面。',
    changed: '嵌入页面的来源已改变，请检查后重新录制。',
    unsupported: '这条录制缺少嵌入页面的识别信息，请重新录制。',
};

export const asRecordedFrameIssue = (value: unknown): RecordedFrameIssue | undefined =>
    typeof value === 'string' && Object.hasOwn(issues, value) ? value as RecordedFrameIssue : undefined;

export const recordedFrameFeedback = (issue: RecordedFrameIssue, locale: 'en' | 'zh-CN' = 'en'): string =>
    (locale === 'zh-CN' ? issuesZh : issues)[issue];
