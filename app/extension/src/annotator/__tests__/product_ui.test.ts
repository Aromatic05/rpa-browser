import test, {afterEach, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {setAnnotatorLocalePreference} from '../i18n.js';
import {
    annotationVisualState,
    deriveCanvasPresentation,
    checkIssueMessage,
    deriveProductStage,
    groupAnnotationBoxes,
    resolveCheckIssueRecovery,
    summarizeEntityDraft,
    candidateDisplayName,
    businessObjectAddOptions,
    businessEffectChoices,
    listEntityBusinessObjects,
    businessFieldBindingOptions,
    businessColumnKindOptions,
    normalizeBusinessEffect,
    recognitionGuideMessage,
    showsBusinessEffectEditor,
} from '../state/product_ui.js';
import type {AnnotationBox} from '../layout/annotation_boxes.js';
import type {CanvasEntityDraft, PickCandidate} from '../types.js';

beforeEach(() => {
    setAnnotatorLocalePreference('zh-CN');
});

afterEach(() => {
    setAnnotatorLocalePreference('auto');
});

const entity = (): CanvasEntityDraft => ({
    id: 'e0',
    source: 'node',
    kind: 'table',
    name: '订单查询列表',
    businessTag: 'orders.main',
    target: {classContains: 'orders-module'},
    annotations: [
        {id: 'f1', type: 'field', name: '订单编号', businessKey: 'orderNo', target: {idEquals: 'orderNo'}, origin: 'inferred', disposition: 'active'},
        {id: 'a1', type: 'action', name: '查询', businessKey: 'search', target: {idEquals: 'search'}, origin: 'inferred', disposition: 'active'},
    ],
    columns: [
        {id: 'c1', fieldKey: 'orderNo', name: '订单编号', actions: [], origin: 'inferred', disposition: 'active'},
        {id: 'c2', fieldKey: 'actions', name: '操作', actions: [
            {id: 'edit', actionIntent: 'edit', text: '编辑', target: {textContains: '编辑'}, origin: 'inferred', disposition: 'active'},
        ], origin: 'inferred', disposition: 'active'},
    ],
    pagination: {actionIntent: 'nextPage', pageTarget: {idEquals: 'nextPage'}},
    origin: 'manual',
});

const box = (kind: AnnotationBox['kind'], id: string): AnnotationBox => ({
    annotationId: id,
    entityId: 'e0',
    kind,
    boxes: [],
    origin: 'inferred',
    disposition: 'active',
    matchCount: 1,
    labelName: id,
    businessKey: id,
});

test('deriveProductStage enforces scope -> recognize -> review -> edit', () => {
    assert.equal(deriveProductStage({hasDraft: false, hasObjects: false, hasArtifact: false, reviewPending: false}), 'scope');
    assert.equal(deriveProductStage({hasDraft: true, hasObjects: false, hasArtifact: false, reviewPending: false}), 'recognize');
    assert.equal(deriveProductStage({hasDraft: true, hasObjects: true, hasArtifact: false, reviewPending: true}), 'review');
    assert.equal(deriveProductStage({hasDraft: true, hasObjects: true, hasArtifact: false, reviewPending: false}), 'edit');
    assert.equal(deriveProductStage({hasDraft: true, hasObjects: true, hasArtifact: true, reviewPending: true}), 'edit');
});

test('deriveCanvasPresentation keeps the confirmed entity focused throughout review and editing', () => {
    assert.deepEqual(deriveCanvasPresentation('scope', false, false), {
        dimOutsideEntity: false,
        showEntity: false,
        showObjects: false,
        showLabels: false,
        showEditor: false,
    });
    assert.deepEqual(deriveCanvasPresentation('recognize', false, true), {
        dimOutsideEntity: true,
        showEntity: true,
        showObjects: false,
        showLabels: false,
        showEditor: false,
    });
    assert.deepEqual(deriveCanvasPresentation('review', false, true), {
        dimOutsideEntity: true,
        showEntity: true,
        showObjects: true,
        showLabels: true,
        showEditor: true,
    });
    assert.deepEqual(deriveCanvasPresentation('edit', false, true), {
        dimOutsideEntity: true,
        showEntity: true,
        showObjects: true,
        showLabels: true,
        showEditor: true,
    });
    assert.deepEqual(deriveCanvasPresentation('edit', true, true), {
        dimOutsideEntity: true,
        showEntity: true,
        showObjects: false,
        showLabels: false,
        showEditor: false,
    });
});

test('annotationVisualState maps inferred, confirmed and broken objects to canvas states', () => {
    const inferred = box('field', 'field');
    assert.deepEqual(annotationVisualState(inferred, null), {
        status: 'inferred',
        dashed: true,
        color: '#16a34a',
    });
    assert.deepEqual(annotationVisualState({...inferred, origin: 'confirmed'}, null), {
        status: 'confirmed',
        dashed: false,
        color: '#16a34a',
    });
    assert.deepEqual(annotationVisualState(inferred, {
        canvasAnnotationId: 'field',
        status: 'missing',
        matchCount: 0,
        expected: 'unique',
        message: 'missing',
        nodeIds: [],
    }), {
        status: 'error',
        dashed: false,
        color: '#dc2626',
    });
});

test('summarizeEntityDraft reports user-facing object counts', () => {
    assert.deepEqual(summarizeEntityDraft(entity()), {
        fields: 1,
        queryActions: 1,
        columns: 2,
        rowActions: 1,
        pagination: 1,
        total: 6,
    });
});

test('summarizeEntityDraft excludes objects marked as not used', () => {
    const draft = entity();
    draft.annotations[0].disposition = 'ignored';
    draft.columns[1].actions[0].disposition = 'ignored';
    assert.deepEqual(summarizeEntityDraft(draft), {
        fields: 0,
        queryActions: 1,
        columns: 2,
        rowActions: 0,
        pagination: 1,
        total: 4,
    });
});

test('listEntityBusinessObjects exposes table semantics instead of generic DOM types', () => {
    const items = listEntityBusinessObjects(entity(), [{
        canvasAnnotationId: 'f1',
        status: 'missing',
        matchCount: 0,
        expected: 'unique',
        message: 'missing',
        nodeIds: [],
    }]);
    assert.deepEqual(items.map((item) => [item.annotationId, item.roleLabel, item.name]), [
        ['f1', '筛选字段', '订单编号'],
        ['a1', '列表操作', '查询'],
        ['c1', '表格列', '订单编号'],
        ['c2', '表格列', '操作'],
        ['edit', '行操作', '编辑'],
        ['e0_pgpage', '分页', '下一页'],
    ]);
    assert.equal('businessKey' in items[0], false);
    assert.equal(items[0].validation, 'missing');
    assert.equal(items[1].validation, 'unchecked');
    assert.equal(items.find((item) => item.annotationId === 'c1')?.canReselect, false);
    assert.equal(items.find((item) => item.annotationId === 'edit')?.canReselect, true);
});

test('businessObjectAddOptions uses business roles for forms and tables', () => {
    assert.deepEqual(businessObjectAddOptions(entity()).map((item) => [item.type, item.label]), [
        ['field', '添加筛选字段'],
        ['action', '添加列表操作'],
    ]);
    const form = {...entity(), kind: 'form' as const};
    assert.deepEqual(businessObjectAddOptions(form).map((item) => [item.type, item.label]), [
        ['field', '添加表单字段'],
        ['action', '添加表单操作'],
    ]);
});


test('business edit choices expose visible semantics while keeping internal keys as values', () => {
    assert.deepEqual(businessFieldBindingOptions(entity()), [
        {value: 'orderNo', label: '订单编号'},
    ]);
    assert.deepEqual(businessColumnKindOptions(), [
        {value: 'text', label: '文本'},
        {value: 'number', label: '数字'},
        {value: 'date', label: '日期时间'},
        {value: 'status', label: '状态'},
        {value: 'action_column', label: '操作列'},
    ]);
});

test('recognition guide stays short and calls out a missing table primary key', () => {
    assert.equal(recognitionGuideMessage(entity()), '识别完成，请选择主键列并检查遗漏项。');
    const withPrimaryKey = entity();
    withPrimaryKey.primaryKey = {fieldKey: 'orderNo'};
    assert.equal(recognitionGuideMessage(withPrimaryKey), '识别完成，请检查遗漏项后保存。');
    assert.equal(recognitionGuideMessage({...entity(), kind: 'form'}), '识别完成，请检查遗漏项后保存。');
});

test('groupAnnotationBoxes hides entity frame and groups business objects', () => {
    const grouped = groupAnnotationBoxes([
        box('entity', 'entity:e0'),
        box('field', 'field'),
        box('action', 'action'),
        box('column', 'column'),
        box('pagination', 'pagination'),
    ]);
    assert.deepEqual(grouped.fields.map((item) => item.annotationId), ['field']);
    assert.deepEqual(grouped.actions.map((item) => item.annotationId), ['action']);
    assert.deepEqual(grouped.columns.map((item) => item.annotationId), ['column']);
    assert.deepEqual(grouped.pagination.map((item) => item.annotationId), ['pagination']);
});

test('candidateDisplayName never exposes region/group/fragile vocabulary', () => {
    const candidate: PickCandidate = {
        level: 'region',
        nodeId: 'orders',
        role: 'region',
        text: '订单查询列表',
        score: 100,
        stabilityHint: 'fragile',
    };
    assert.equal(candidateDisplayName(candidate, 'entity'), '订单查询列表');
    assert.equal(candidateDisplayName({...candidate, text: ''}, 'entity'), '业务区域');
    assert.equal(candidateDisplayName({...candidate, level: 'field', text: ''}, 'annotation'), '字段');
});

test('checkIssueMessage explains blocking results without technical vocabulary', () => {
    assert.equal(
        checkIssueMessage(true, null, null),
        '页面内容已经变化。请重新识别后再保存。',
    );
    assert.equal(
        checkIssueMessage(false, {
            canvasAnnotationId: 'field-1',
            status: 'missing',
            matchCount: 0,
            expected: 'unique',
            message: 'missing',
            nodeIds: [],
        }, '订单编号'),
        '“订单编号”未能在页面中找到，请重新选择它的位置。',
    );
    assert.equal(
        checkIssueMessage(false, {
            canvasAnnotationId: 'field-1',
            status: 'multiple',
            matchCount: 2,
            expected: 'unique',
            message: 'multiple',
            nodeIds: [],
        }, '查询按钮'),
        '“查询按钮”匹配到多个对象，请缩小选择范围。',
    );
});


test('resolveCheckIssueRecovery routes broken objects to direct reselection', () => {
    const draftEntity = entity();
    const issue = (canvasAnnotationId: string) => ({
        canvasAnnotationId,
        status: 'missing' as const,
        matchCount: 0,
        expected: 'unique' as const,
        message: 'missing',
        nodeIds: [],
    });

    assert.deepEqual(resolveCheckIssueRecovery([draftEntity], issue('entity:e0')), {
        kind: 'entity', entityId: 'e0', annotationId: 'entity:e0',
    });
    assert.deepEqual(resolveCheckIssueRecovery([draftEntity], issue('f1')), {
        kind: 'item', entityId: 'e0', annotationId: 'f1',
    });
    assert.deepEqual(resolveCheckIssueRecovery([draftEntity], issue('edit')), {
        kind: 'item', entityId: 'e0', annotationId: 'edit',
    });
    assert.deepEqual(resolveCheckIssueRecovery([draftEntity], issue('e0_pgpage')), {
        kind: 'item', entityId: 'e0', annotationId: 'e0_pgpage',
    });
    assert.equal(resolveCheckIssueRecovery([draftEntity], issue('c1')), null);
});

test('businessEffectChoices exposes plain-language safety choices keyed by internal reversibility', () => {
    const choices = businessEffectChoices();
    assert.deepEqual(choices.map((choice) => choice.value), [
        'unknown',
        'reversible',
        'compensatable',
        'irreversible',
    ]);
    assert.equal(choices[0].label, '不确定');
    assert.equal(choices[0].value, 'unknown');
    assert.match(choices[3].hint || '', /人工确认/);
    assert.equal(new Set(choices.map((choice) => choice.label)).size, choices.length);
});

test('normalizeBusinessEffect treats absent and legacy members as unknown', () => {
    assert.equal(normalizeBusinessEffect(undefined), 'unknown');
    assert.equal(normalizeBusinessEffect({reversibility: 'reversible'}), 'reversible');
    assert.equal(normalizeBusinessEffect({reversibility: 'irreversible'}), 'irreversible');
});

test('showsBusinessEffectEditor scopes safety to mutating actions and form fields', () => {
    const table = entity();
    const form = {...table, kind: 'form' as const};
    assert.equal(showsBusinessEffectEditor(table, 'action'), true);
    assert.equal(showsBusinessEffectEditor(table, 'row_action'), true);
    assert.equal(showsBusinessEffectEditor(table, 'field'), false);
    assert.equal(showsBusinessEffectEditor(form, 'action'), true);
    assert.equal(showsBusinessEffectEditor(form, 'row_action'), true);
    assert.equal(showsBusinessEffectEditor(form, 'field'), true);
    assert.equal(showsBusinessEffectEditor({...table, kind: 'dialog'}, 'field'), false);
    assert.equal(showsBusinessEffectEditor({...table, kind: 'panel'}, 'field'), false);
    assert.equal(showsBusinessEffectEditor(null, 'action'), false);
});

test('product_ui localized labels switch cleanly to English when annotator locale is en', () => {
    setAnnotatorLocalePreference('en');
    const items = listEntityBusinessObjects(entity());
    assert.deepEqual(items.map((item) => item.roleLabel), [
        'Filter field',
        'List action',
        'Table column',
        'Table column',
        'Row action',
        'Pagination',
    ]);
    assert.equal(items.at(-1)?.name, 'Next page');
    assert.deepEqual(businessObjectAddOptions(entity()).map((item) => [item.label, item.shortLabel]), [
        ['Add filter field', 'Filter field'],
        ['Add list action', 'List action'],
    ]);
    assert.equal(
        recognitionGuideMessage(entity()),
        'Recognition complete. Select a primary key column and review any missing items.',
    );
    assert.equal(
        checkIssueMessage(true, null, null),
        'Page content has changed. Re-recognize before saving.',
    );
    assert.equal(businessEffectChoices()[0].label, 'Not sure');
    assert.equal(candidateDisplayName(null, 'entity'), 'Business area');
});
