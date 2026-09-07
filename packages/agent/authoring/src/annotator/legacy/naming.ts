import type {ObservationNodeId, PageObservation} from '@rpa/snapshot/model';

export const fieldKey = (
    observation: PageObservation,
    nodeId: ObservationNodeId,
    label: string,
    index: number,
): string => observation.attributes[nodeId]?.name
    ?? observation.attributes[nodeId]?.id
    ?? slug(label)
    ?? `field_${String(index)}`;

export const isOperationColumnName = (value: string): boolean =>
    /操作|动作|管理|operations?|actions?/iu.test(value.replace(/\s+/gu, ''));

export const normalizeActionLabel = (value: string): string => value
    .replace(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();

export const inferActionIntent = (value: string | undefined): string | undefined => {
    const normalized = value?.toLowerCase().replace(/\s+/gu, '') ?? '';
    if (!normalized) {return undefined;}
    if (/查询|搜索|search/u.test(normalized)) {return 'search';}
    if (/重置|清空|reset/u.test(normalized)) {return 'reset';}
    if (/下载|导出|download|export/u.test(normalized)) {return 'download';}
    if (/确认发货|发货|ship|dispatch/u.test(normalized)) {return 'confirmShipment';}
    if (/提交|submit/u.test(normalized)) {return 'submit';}
    if (/保存|save/u.test(normalized)) {return 'save';}
    if (/新增|创建|add|create/u.test(normalized)) {return 'create';}
    if (/编辑|修改|edit/u.test(normalized)) {return 'edit';}
    if (/删除|移除|delete|remove/u.test(normalized)) {return 'delete';}
    if (/查看|详情|view|detail/u.test(normalized)) {return 'view';}
    return slug(normalized) || undefined;
};

export const slug = (value: string): string => value.trim().toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48);
