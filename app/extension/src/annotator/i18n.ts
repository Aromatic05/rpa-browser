import {computed, ref, type ComputedRef, type Ref} from 'vue';

export const ANNOTATOR_LOCALE_STORAGE_KEY = 'rpaUiLocale';

export type AnnotatorLocale = 'en' | 'zh-CN';
export type AnnotatorLocalePreference = 'auto' | AnnotatorLocale;
export type AnnotatorTranslationVars = Readonly<Record<string, string | number>>;

type ChromeStorageChange = Readonly<{newValue?: unknown}>;
type ChromeLocaleHost = Readonly<{
    i18n?: Readonly<{getUILanguage?: () => string}>;
    storage?: Readonly<{
        local?: Readonly<{
            get: (keys: string[]) => Promise<Record<string, unknown>>;
            set: (items: Record<string, unknown>) => Promise<void>;
        }>;
        onChanged?: Readonly<{
            addListener: (listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void) => void;
            removeListener: (listener: (changes: Record<string, ChromeStorageChange>, areaName: string) => void) => void;
        }>;
    }>;
}>;

const chromeHost = (): ChromeLocaleHost | undefined =>
    (globalThis as unknown as {chrome?: ChromeLocaleHost}).chrome;

const zhCN = {
    // Dock & general actions
    'dock.applyPendingFirst': '请先应用当前修改',
    'dock.applyOrCancelPending': '请先应用或取消当前修改。',
    'dock.applyOrCancelPendingTitle': '请先应用或取消当前修改',
    'dock.recognizedResults': '识别结果',
    'dock.recognizedCount': '识别结果 {count}',
    'dock.adjustArea': '调整范围',
    'dock.saveAndExit': '保存并退出',
    'dock.saveRulesAndExitTitle': '保存规则并退出',
    'dock.saved': '✓ 已保存',
    'dock.checking': '检查中…',
    'dock.saving': '保存中…',
    'dock.applyChangesShort': '先应用当前修改',
    'dock.undo': '撤销',
    'dock.redo': '重做',
    'dock.settings': '设置',
    'dock.closeCanvas': '关闭画布',
    'dock.dismissNotice': '关闭提示',
    'dock.dragToolbar': '拖动工具栏',
    'dock.exitConfirmNotice': '有未保存修改，关闭画布后仍保留为草稿。',
    'dock.continueEditing': '继续编辑',
    'dock.unsavedKeptAsDraft': '未保存修改会保留为草稿。',

    // Entry choice
    'entry.draftAndSaved': '发现未完成草稿和已有标注',
    'entry.draftOnly': '发现未完成草稿',
    'entry.savedOnly': '发现已有标注',
    'entry.discardConfirm': '舍弃未完成草稿？',
    'entry.keepDraft': '保留草稿',
    'entry.discardAndNew': '舍弃并新建',
    'entry.continueDraft': '继续草稿',
    'entry.selectSaved': '选择已有标注',
    'entry.editExisting': '编辑已有',
    'entry.startFresh': '新建标注',

    // Settings popover
    'settings.title': '区域设置',
    'settings.close': '关闭设置',
    'settings.areaNameLabel': '业务区域名称',
    'settings.areaNamePlaceholder': '例如：订单查询列表',
    'settings.defaultAreaName': '业务区域',
    'settings.cancel': '取消',
    'settings.apply': '应用',
    'settings.reRecognize': '重新识别',
    'settings.reRecognizeTitle': '重新分析当前区域',
    'settings.reRecognizeBlockedTitle': '请先应用或取消名称修改',

    // Busy states
    'busy.recognize': '正在分析当前页面…',
    'busy.check': '正在检查标注…',
    'busy.save': '正在保存…',
    'busy.pick': '正在识别所选对象…',

    // Error recovery & notices
    'error.action.reselectScope': '重新选择范围',
    'error.action.reselectTarget': '重新选择位置',
    'error.action.reRecognize': '重新识别',
    'error.action.retry': '重试',
    'error.cannotStartFresh': '无法新建标注：{message}',
    'error.cannotOpenSaved': '无法打开已有标注：{message}',
    'error.cannotKeepDraft': '无法保留草稿：{message}',
    'error.draftStorageUnavailable': '草稿存储不可用',
    'error.draftVerifyFailed': '草稿写入校验失败',
    'error.selectEntityFirst': '请先选择并确认实体区域。',
    'error.pickerUnavailable': '选择器不可用：未连接到本地服务。',
    'error.pickFailed': '选择失败：{message}',
    'error.invalidPickTarget': '所选对象不能作为{target}，请重新点击。',
    'error.invalidPickTargetFallback': '当前业务对象',
    'error.noEntityDetected': '没有识别到完整区域，请点击区域内的字段或表格后重试。',
    'error.noSaveableArea': '没有找到可保存的区域，请重新选择。',
    'error.noActiveEntity': '当前没有已选中的业务区域，无法确认选择。',
    'error.entityNotFound': '未找到业务区域：{entityId}',
    'error.timeout': '本地 RPA 服务没有响应。请确认运行窗口仍然开启，然后重试。',
    'error.connectFailed': '无法连接到本地 RPA 服务。',
    'error.conflict': '规则已被其他编辑器修改。请重新打开规则并合并更改。',
    'error.checkFailed': '检查失败：{message}',
    'error.saveFailed': '保存失败：{message}',
    'error.recognizeFailed': '识别失败：{message}',
    'error.recognizeNoEntity': '识别失败：请先选择并确认实体区域。',

    // Guides & toasts
    'guide.reRecognized': '已重新识别，可使用撤销恢复。',
    'guide.deleted': '已删除，可使用撤销恢复。',
    'guide.ignored': '已设为不使用，可使用撤销恢复。',
    'guide.confirmDeleteInDetail': '请在详情中确认删除。',
    'guide.recognitionMissingPk': '识别完成，请选择主键列并检查遗漏项。',
    'guide.recognitionDone': '识别完成，请检查遗漏项后保存。',

    // Pick guide & overlay
    'pick.guideEntityTitle': '点击要自动化的区域',
    'pick.guideEntityHint': '点击区域内任意内容后确认。',
    'pick.guideObjectTitle': '点击要添加的{target}',
    'pick.guideObjectHint': '选择后可确认或调整范围。',
    'pick.hideGuide': '隐藏',
    'pick.exitPick': '退出选择',
    'pick.overlayScopeTitle': '当前选择范围',
    'pick.overlayAddingTitle': '正在添加{target}',
    'pick.overlayObjectTitle': '当前页面对象',
    'pick.narrowAria': '缩小选择范围',
    'pick.narrowButton': '↓ 缩小范围',
    'pick.expandAria': '扩大选择范围',
    'pick.expandButton': '↑ 扩大范围',
    'pick.cancel': '退出',
    'pick.confirmScope': '确认范围',
    'pick.confirmAdd': '确认添加',
    'pick.confirmObject': '确认对象',

    // Business object panel
    'panel.title': '识别结果',
    'panel.dragTitle': '拖动识别结果',
    'panel.currentArea': '当前区域',
    'panel.closeAria': '关闭识别结果',
    'panel.summaryAria': '识别结果统计',
    'panel.summaryFilters': '查询条件 {count}',
    'panel.summaryListActions': '列表操作 {count}',
    'panel.summaryColumns': '表格列 {count}',
    'panel.summaryRowActions': '行操作 {count}',
    'panel.summaryPagination': '分页 {count}',
    'panel.empty': '没有识别到内容，可从下方手动添加。',
    'panel.reselect': '重选位置',
    'panel.stateIgnored': '不使用',
    'panel.stateNeedsFix': '需要处理',
    'panel.stateVerified': '已定位',
    'panel.stateDetected': '已识别',
    'panel.stateAdjusted': '已调整',

    // Edit card & label layer
    'edit.dragTitle': '拖动详情卡',
    'edit.closeAria': '取消并关闭详情',
    'edit.nameLabel': '名称',
    'edit.mappedColumnLabel': '对应表格列',
    'edit.contentTypeLabel': '内容类型',
    'edit.actionIntentLabel': '作用',
    'edit.currentFieldFallback': '当前字段',
    'edit.effectFieldQuestion': '填写这个字段可以撤销吗？',
    'edit.effectActionQuestion': '这个操作可以撤销吗？',
    'edit.primaryKeyTitle': '主键列',
    'edit.primaryKeyDescription': '用于唯一识别表格中的一行数据',
    'edit.narrowRange': '缩小范围',
    'edit.expandRange': '扩大范围',
    'edit.reselectTarget': '重新选择位置',
    'edit.ignore': '不使用',
    'edit.deleteTrigger': '删除…',
    'edit.deleteConfirmPrompt': '确认删除这个对象？',
    'edit.deleteConfirmAction': '确认删除',
    'edit.cancel': '取消',
    'edit.apply': '应用',
    'edit.paginationControl': '分页控件',
    'label.primaryKeyBadge': '主键',

    // Roles & semantics (product_ui)
    'role.businessArea': '业务区域',
    'role.pageObject': '页面对象',
    'role.filterField': '筛选字段',
    'role.listAction': '列表操作',
    'role.formField': '表单字段',
    'role.formAction': '表单操作',
    'role.field': '字段',
    'role.action': '操作',
    'role.tableColumn': '表格列',
    'role.rowAction': '行操作',
    'role.pagination': '分页',
    'role.nextPage': '下一页',
    'role.dataRow': '数据行',
    'role.area': '区域',

    // Add options
    'add.filterField.label': '添加筛选字段',
    'add.filterField.desc': '用于向列表筛选条件输入内容',
    'add.listAction.label': '添加列表操作',
    'add.listAction.desc': '用于查询、下载等列表级操作',
    'add.formField.label': '添加表单字段',
    'add.formField.desc': '用于填写或选择表单值',
    'add.formAction.label': '添加表单操作',
    'add.formAction.desc': '用于提交、保存等表单操作',
    'add.field.label': '添加字段',
    'add.field.desc': '用于读取或填写页面内容',
    'add.action.label': '添加操作',
    'add.action.desc': '用于点击页面操作',

    // Column kinds
    'columnKind.text': '文本',
    'columnKind.number': '数字',
    'columnKind.date': '日期时间',
    'columnKind.status': '状态',
    'columnKind.action_column': '操作列',

    // Action intents
    'intent.view': '查看',
    'intent.edit': '编辑',
    'intent.delete': '删除',
    'intent.confirm': '确认',
    'intent.approve': '通过',
    'intent.reject': '拒绝',
    'intent.submit': '提交',
    'intent.save': '保存',
    'intent.cancel': '取消',
    'intent.next': '下一步',
    'intent.previous': '上一步',
    'intent.search': '查询',
    'intent.reset': '重置条件',
    'intent.export': '导出列表',
    'intent.refresh': '刷新列表',
    'intent.create': '新增记录',
    'intent.currentFallback': '当前操作',

    // Effect reversibility
    'effect.unknown.label': '不确定',
    'effect.unknown.hint': '按保守策略处理：运行时不会假定此操作可以恢复。',
    'effect.reversible.label': '可以撤销',
    'effect.reversible.hint': '在已声明的语义范围内，运行时可以退回该操作执行前的状态。',
    'effect.compensatable.label': '可业务抵偿',
    'effect.compensatable.hint': '存在反向业务操作可以抵偿（例如冲销），但不保证恢复原始状态。',
    'effect.irreversible.label': '不可撤销',
    'effect.irreversible.hint': '执行后无法撤销；运行到此处前需要人工确认。',

    // Check validation messages
    'check.stale': '页面内容已经变化。请重新识别后再保存。',
    'check.itemFallback': '这个对象',
    'check.missing': '“{name}”未能在页面中找到，请重新选择它的位置。',
    'check.multiple': '“{name}”匹配到多个对象，请缩小选择范围。',
    'check.invalid': '“{name}”的标注无效，请重新选择或检查高级设置。',

    // Developer/canonical panel (panel.ts)
    'devPanel.profilePlaceholder': '规则名称',
    'devPanel.pageKind.form': '表单',
    'devPanel.pageKind.table': '表格',
    'devPanel.pageKind.dialog': '弹窗',
    'devPanel.pageKind.list': '列表',
    'devPanel.pageKind.panel': '面板',
    'devPanel.pageKind.toolbar': '工具栏',
    'devPanel.pageKind.kv': '键值',
    'devPanel.urlPatternPlaceholder': 'URL 匹配规则（可选）',
    'devPanel.businessValuePlaceholder': '业务标识值',
    'devPanel.displayNamePlaceholder': '显示名称或文本（可选）',
    'devPanel.draftAriaLabel': '实体规则草稿',
    'devPanel.action.open': '打开',
    'devPanel.action.inspectPage': '检查页面',
    'devPanel.action.pick': '拾取',
    'devPanel.action.recognize': '识别',
    'devPanel.action.visualize': '可视化',
    'devPanel.action.applyAnnotation': '应用标注',
    'devPanel.action.check': '检查',
    'devPanel.action.save': '保存',
    'devPanel.action.remove': '移除',
    'devPanel.section.profileAndPage': '规则与页面',
    'devPanel.section.canonicalTarget': '标准目标',
    'devPanel.section.bindings': '语义绑定',
    'devPanel.section.validation': '校验结果',
    'devPanel.section.advancedJson': '高级 JSON',
    'devPanel.pickTargetFirst': '请先拾取页面目标',
    'devPanel.noSupportedAnnotation': '暂无支持的标注类型',
    'devPanel.noAnnotationsYet': '暂无标注，请先拾取目标并应用业务语义。',
    'devPanel.noDiagnostics': '暂无诊断信息。',
    'devPanel.selectionNone': '尚未确认选择。',
    'devPanel.selectionResolved': '已选择标准节点：{nodeId}',
    'devPanel.selectionAmbiguous': '选择存在歧义：{nodes}',
    'devPanel.selectionStale': '选择已过期，请重新拾取目标。',
    'devPanel.semantic.entity': '业务实体',
    'devPanel.semantic.field': '表单字段',
    'devPanel.semantic.action': '表单操作',
    'devPanel.semantic.column': '表格列',
    'devPanel.semantic.primary-key': '表格主键',
    'devPanel.semantic.table-action': '表格行操作',
    'devPanel.placeholder.entity': '业务标识，例如 order.form',
    'devPanel.placeholder.field': '字段键，例如 buyer',
    'devPanel.placeholder.action': '操作意图，例如 submit',
    'devPanel.placeholder.column': '字段键，例如 orderNo',
    'devPanel.placeholder.primary-key': '字段键，例如 orderNo',
    'devPanel.placeholder.table-action': '操作意图，例如 approve',
    'devPanel.bindingPrimaryKey': '主键',
    'devPanel.bindingColumns': '{count} 列',
    'devPanel.error.selectTargetFirst': '请先选择一个标准目标',
    'devPanel.error.profileRequired': '请填写规则名称',
    'devPanel.error.fieldRequired': '请填写{field}',
} as const;

export type AnnotatorMessageKey = keyof typeof zhCN;

const en: Record<AnnotatorMessageKey, string> = {
    // Dock & general actions
    'dock.applyPendingFirst': 'Apply current changes first',
    'dock.applyOrCancelPending': 'Apply or cancel your current changes first.',
    'dock.applyOrCancelPendingTitle': 'Apply or cancel current changes first',
    'dock.recognizedResults': 'Recognized items',
    'dock.recognizedCount': 'Recognized {count}',
    'dock.adjustArea': 'Adjust area',
    'dock.saveAndExit': 'Save & exit',
    'dock.saveRulesAndExitTitle': 'Save rules and exit',
    'dock.saved': '✓ Saved',
    'dock.checking': 'Checking…',
    'dock.saving': 'Saving…',
    'dock.applyChangesShort': 'Apply changes first',
    'dock.undo': 'Undo',
    'dock.redo': 'Redo',
    'dock.settings': 'Settings',
    'dock.closeCanvas': 'Close canvas',
    'dock.dismissNotice': 'Dismiss notice',
    'dock.dragToolbar': 'Drag toolbar',
    'dock.exitConfirmNotice': 'Unsaved changes will be kept as a draft after closing.',
    'dock.continueEditing': 'Keep editing',
    'dock.unsavedKeptAsDraft': 'Unsaved changes will be kept as a draft.',

    // Entry choice
    'entry.draftAndSaved': 'Found an unfinished draft and saved rules',
    'entry.draftOnly': 'Found an unfinished draft',
    'entry.savedOnly': 'Found saved rules',
    'entry.discardConfirm': 'Discard unfinished draft?',
    'entry.keepDraft': 'Keep draft',
    'entry.discardAndNew': 'Discard & start new',
    'entry.continueDraft': 'Resume draft',
    'entry.selectSaved': 'Select saved rules',
    'entry.editExisting': 'Edit saved',
    'entry.startFresh': 'New rules',

    // Settings popover
    'settings.title': 'Area settings',
    'settings.close': 'Close settings',
    'settings.areaNameLabel': 'Business area name',
    'settings.areaNamePlaceholder': 'e.g. Order search list',
    'settings.defaultAreaName': 'Business area',
    'settings.cancel': 'Cancel',
    'settings.apply': 'Apply',
    'settings.reRecognize': 'Re-recognize',
    'settings.reRecognizeTitle': 'Re-analyze current area',
    'settings.reRecognizeBlockedTitle': 'Apply or cancel name changes first',

    // Busy states
    'busy.recognize': 'Analyzing current page…',
    'busy.check': 'Checking rules…',
    'busy.save': 'Saving…',
    'busy.pick': 'Identifying selected element…',

    // Error recovery & notices
    'error.action.reselectScope': 'Reselect area',
    'error.action.reselectTarget': 'Reselect target',
    'error.action.reRecognize': 'Re-recognize',
    'error.action.retry': 'Retry',
    'error.cannotStartFresh': 'Unable to start new rules: {message}',
    'error.cannotOpenSaved': 'Unable to open saved rules: {message}',
    'error.cannotKeepDraft': 'Unable to keep draft: {message}',
    'error.draftStorageUnavailable': 'Draft storage is unavailable',
    'error.draftVerifyFailed': 'Failed to verify saved draft',
    'error.selectEntityFirst': 'Select and confirm a target area first.',
    'error.pickerUnavailable': 'Picker unavailable: no dispatch client.',
    'error.pickFailed': 'Pick failed: {message}',
    'error.invalidPickTarget': 'Selected element cannot be used as {target}. Please click another element.',
    'error.invalidPickTargetFallback': 'this business item',
    'error.noEntityDetected': 'Could not identify a complete area. Click a field or table inside the area and try again.',
    'error.noSaveableArea': 'No saveable area was found. Please select again.',
    'error.noActiveEntity': 'Cannot confirm pick without an active area.',
    'error.entityNotFound': 'Area not found: {entityId}',
    'error.timeout': 'Local RPA service did not respond. Make sure the runtime window is still open and try again.',
    'error.connectFailed': 'Unable to connect to the local RPA service.',
    'error.conflict': 'Rules were modified elsewhere. Reopen the rules and merge your changes.',
    'error.checkFailed': 'Check failed: {message}',
    'error.saveFailed': 'Save failed: {message}',
    'error.recognizeFailed': 'Recognition failed: {message}',
    'error.recognizeNoEntity': 'Recognition failed: select and confirm a target area first.',

    // Guides & toasts
    'guide.reRecognized': 'Re-recognized. Use Undo to restore.',
    'guide.deleted': 'Deleted. Use Undo to restore.',
    'guide.ignored': 'Marked as unused. Use Undo to restore.',
    'guide.confirmDeleteInDetail': 'Confirm deletion in the details card.',
    'guide.recognitionMissingPk': 'Recognition complete. Select a primary key column and review any missing items.',
    'guide.recognitionDone': 'Recognition complete. Review any missing items, then save.',

    // Pick guide & overlay
    'pick.guideEntityTitle': 'Click the area to automate',
    'pick.guideEntityHint': 'Click any element inside the area, then confirm.',
    'pick.guideObjectTitle': 'Click the {target} to add',
    'pick.guideObjectHint': 'Confirm or adjust the selection scope after clicking.',
    'pick.hideGuide': 'Hide',
    'pick.exitPick': 'Exit pick',
    'pick.overlayScopeTitle': 'Selected area',
    'pick.overlayAddingTitle': 'Adding {target}',
    'pick.overlayObjectTitle': 'Selected element',
    'pick.narrowAria': 'Narrow selection',
    'pick.narrowButton': '↓ Narrow',
    'pick.expandAria': 'Expand selection',
    'pick.expandButton': '↑ Expand',
    'pick.cancel': 'Cancel',
    'pick.confirmScope': 'Confirm area',
    'pick.confirmAdd': 'Confirm add',
    'pick.confirmObject': 'Confirm',

    // Business object panel
    'panel.title': 'Recognized items',
    'panel.dragTitle': 'Drag panel',
    'panel.currentArea': 'Current area',
    'panel.closeAria': 'Close recognized items',
    'panel.summaryAria': 'Recognized summary',
    'panel.summaryFilters': 'Filters {count}',
    'panel.summaryListActions': 'List actions {count}',
    'panel.summaryColumns': 'Columns {count}',
    'panel.summaryRowActions': 'Row actions {count}',
    'panel.summaryPagination': 'Pagination {count}',
    'panel.empty': 'No items detected yet. Add one manually below.',
    'panel.reselect': 'Reselect',
    'panel.stateIgnored': 'Unused',
    'panel.stateNeedsFix': 'Needs fix',
    'panel.stateVerified': 'Verified',
    'panel.stateDetected': 'Detected',
    'panel.stateAdjusted': 'Updated',

    // Edit card & label layer
    'edit.dragTitle': 'Drag details card',
    'edit.closeAria': 'Cancel and close details',
    'edit.nameLabel': 'Name',
    'edit.mappedColumnLabel': 'Mapped column',
    'edit.contentTypeLabel': 'Content type',
    'edit.actionIntentLabel': 'Action intent',
    'edit.currentFieldFallback': 'Current field',
    'edit.effectFieldQuestion': 'Can filling this field be undone?',
    'edit.effectActionQuestion': 'Can this action be undone?',
    'edit.primaryKeyTitle': 'Primary key',
    'edit.primaryKeyDescription': 'Uniquely identifies each row in the table',
    'edit.narrowRange': 'Narrow',
    'edit.expandRange': 'Expand',
    'edit.reselectTarget': 'Reselect target',
    'edit.ignore': 'Ignore',
    'edit.deleteTrigger': 'Delete…',
    'edit.deleteConfirmPrompt': 'Delete this item?',
    'edit.deleteConfirmAction': 'Delete',
    'edit.cancel': 'Cancel',
    'edit.apply': 'Apply',
    'edit.paginationControl': 'Pagination control',
    'label.primaryKeyBadge': 'PK',

    // Roles & semantics (product_ui)
    'role.businessArea': 'Business area',
    'role.pageObject': 'Page element',
    'role.filterField': 'Filter field',
    'role.listAction': 'List action',
    'role.formField': 'Form field',
    'role.formAction': 'Form action',
    'role.field': 'Field',
    'role.action': 'Action',
    'role.tableColumn': 'Table column',
    'role.rowAction': 'Row action',
    'role.pagination': 'Pagination',
    'role.nextPage': 'Next page',
    'role.dataRow': 'Data row',
    'role.area': 'Area',

    // Add options
    'add.filterField.label': 'Add filter field',
    'add.filterField.desc': 'Enter values into list filter inputs',
    'add.listAction.label': 'Add list action',
    'add.listAction.desc': 'Search, export, or other list-level actions',
    'add.formField.label': 'Add form field',
    'add.formField.desc': 'Fill or select a form field value',
    'add.formAction.label': 'Add form action',
    'add.formAction.desc': 'Submit, save, or other form actions',
    'add.field.label': 'Add field',
    'add.field.desc': 'Read or fill page content',
    'add.action.label': 'Add action',
    'add.action.desc': 'Click a page action',

    // Column kinds
    'columnKind.text': 'Text',
    'columnKind.number': 'Number',
    'columnKind.date': 'Date & time',
    'columnKind.status': 'Status',
    'columnKind.action_column': 'Action column',

    // Action intents
    'intent.view': 'View',
    'intent.edit': 'Edit',
    'intent.delete': 'Delete',
    'intent.confirm': 'Confirm',
    'intent.approve': 'Approve',
    'intent.reject': 'Reject',
    'intent.submit': 'Submit',
    'intent.save': 'Save',
    'intent.cancel': 'Cancel',
    'intent.next': 'Next',
    'intent.previous': 'Previous',
    'intent.search': 'Search',
    'intent.reset': 'Reset filters',
    'intent.export': 'Export list',
    'intent.refresh': 'Refresh list',
    'intent.create': 'Create record',
    'intent.currentFallback': 'Current action',

    // Effect reversibility
    'effect.unknown.label': 'Not sure',
    'effect.unknown.hint': 'Handled conservatively: runtime will not assume this action can be undone.',
    'effect.reversible.label': 'Reversible',
    'effect.reversible.hint': 'Within declared semantics, runtime can revert to the state before this action.',
    'effect.compensatable.label': 'Compensatable',
    'effect.compensatable.hint': 'A reverse business action can compensate (e.g. refund), though original state is not guaranteed.',
    'effect.irreversible.label': 'Irreversible',
    'effect.irreversible.hint': 'Cannot be undone once executed; requires human confirmation before running.',

    // Check validation messages
    'check.stale': 'Page content has changed. Re-recognize before saving.',
    'check.itemFallback': 'this item',
    'check.missing': '"{name}" could not be found on the page. Please reselect its target.',
    'check.multiple': '"{name}" matched multiple elements. Please narrow the selection.',
    'check.invalid': 'Annotation for "{name}" is invalid. Please reselect or check advanced settings.',

    // Developer/canonical panel (panel.ts)
    'devPanel.profilePlaceholder': 'Profile name',
    'devPanel.pageKind.form': 'Form',
    'devPanel.pageKind.table': 'Table',
    'devPanel.pageKind.dialog': 'Dialog',
    'devPanel.pageKind.list': 'List',
    'devPanel.pageKind.panel': 'Panel',
    'devPanel.pageKind.toolbar': 'Toolbar',
    'devPanel.pageKind.kv': 'Key/value',
    'devPanel.urlPatternPlaceholder': 'URL pattern (optional)',
    'devPanel.businessValuePlaceholder': 'Business value',
    'devPanel.displayNamePlaceholder': 'Display name / text (optional)',
    'devPanel.draftAriaLabel': 'entity_rules draft',
    'devPanel.action.open': 'Open',
    'devPanel.action.inspectPage': 'Inspect page',
    'devPanel.action.pick': 'Pick',
    'devPanel.action.recognize': 'Recognize',
    'devPanel.action.visualize': 'Visualize',
    'devPanel.action.applyAnnotation': 'Apply annotation',
    'devPanel.action.check': 'Check',
    'devPanel.action.save': 'Save',
    'devPanel.action.remove': 'Remove',
    'devPanel.section.profileAndPage': 'Profile and page',
    'devPanel.section.canonicalTarget': 'Canonical target',
    'devPanel.section.bindings': 'Bindings',
    'devPanel.section.validation': 'Validation',
    'devPanel.section.advancedJson': 'Advanced JSON',
    'devPanel.pickTargetFirst': 'Pick a page target first',
    'devPanel.noSupportedAnnotation': 'No supported annotation',
    'devPanel.noAnnotationsYet': 'No annotations yet. Pick a target and apply business semantics.',
    'devPanel.noDiagnostics': 'No diagnostics.',
    'devPanel.selectionNone': 'No confirmed selection.',
    'devPanel.selectionResolved': 'Selected canonical node: {nodeId}',
    'devPanel.selectionAmbiguous': 'Ambiguous selection: {nodes}',
    'devPanel.selectionStale': 'Selection is stale. Pick the target again.',
    'devPanel.semantic.entity': 'Business entity',
    'devPanel.semantic.field': 'Form field',
    'devPanel.semantic.action': 'Form action',
    'devPanel.semantic.column': 'Table column',
    'devPanel.semantic.primary-key': 'Table primary key',
    'devPanel.semantic.table-action': 'Table row action',
    'devPanel.placeholder.entity': 'businessTag, e.g. order.form',
    'devPanel.placeholder.field': 'fieldKey, e.g. buyer',
    'devPanel.placeholder.action': 'actionIntent, e.g. submit',
    'devPanel.placeholder.column': 'fieldKey, e.g. orderNo',
    'devPanel.placeholder.primary-key': 'fieldKey, e.g. orderNo',
    'devPanel.placeholder.table-action': 'actionIntent, e.g. approve',
    'devPanel.bindingPrimaryKey': 'primary-key',
    'devPanel.bindingColumns': '{count} columns',
    'devPanel.error.selectTargetFirst': 'select a canonical target first',
    'devPanel.error.profileRequired': 'profile name is required',
    'devPanel.error.fieldRequired': '{field} is required',
};

export const ANNOTATOR_MESSAGES: Readonly<Record<AnnotatorLocale, Readonly<Record<AnnotatorMessageKey, string>>>> = {
    'zh-CN': zhCN,
    en,
};

export const normalizeAnnotatorLocalePreference = (value: unknown): AnnotatorLocalePreference => {
    if (value === 'en' || value === 'zh-CN' || value === 'auto') {return value;}
    return 'auto';
};

export const detectAnnotatorBrowserLocale = (explicitLanguage?: string): AnnotatorLocale => {
    const candidate = explicitLanguage
        ?? chromeHost()?.i18n?.getUILanguage?.()
        ?? (typeof globalThis.navigator !== 'undefined' && typeof globalThis.navigator.language === 'string'
            ? globalThis.navigator.language
            : undefined)
        ?? 'en';
    return /^zh(?:-|_|$)/iu.test(candidate.trim()) ? 'zh-CN' : 'en';
};

export const resolveAnnotatorLocale = (
    preference: AnnotatorLocalePreference,
    explicitLanguage?: string,
): AnnotatorLocale => (
    preference === 'auto'
        ? detectAnnotatorBrowserLocale(explicitLanguage)
        : preference
);

const localePreference: Ref<AnnotatorLocalePreference> = ref('auto');
const localeVersion = ref(0);
const listeners = new Set<(locale: AnnotatorLocale, preference: AnnotatorLocalePreference) => void>();

const activeLocale: ComputedRef<AnnotatorLocale> = computed(() => {
    void localeVersion.value;
    return resolveAnnotatorLocale(localePreference.value);
});

export const getAnnotatorLocalePreference = (): AnnotatorLocalePreference => localePreference.value;

export const getAnnotatorLocale = (): AnnotatorLocale => activeLocale.value;

export const setAnnotatorLocalePreference = (preference: AnnotatorLocalePreference): AnnotatorLocale => {
    const normalized = normalizeAnnotatorLocalePreference(preference);
    localePreference.value = normalized;
    localeVersion.value += 1;
    const resolved = activeLocale.value;
    for (const listener of listeners) {
        listener(resolved, normalized);
    }
    return resolved;
};

export const subscribeAnnotatorLocale = (
    listener: (locale: AnnotatorLocale, preference: AnnotatorLocalePreference) => void,
): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

const interpolate = (template: string, vars?: AnnotatorTranslationVars): string => {
    if (!vars) {return template;}
    return template.replace(/\{([A-Za-z0-9_]+)\}/gu, (match, name: string) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);
};

export const formatAnnotatorMessage = (
    locale: AnnotatorLocale,
    key: AnnotatorMessageKey,
    vars?: AnnotatorTranslationVars,
): string => interpolate(ANNOTATOR_MESSAGES[locale][key], vars);

export const at = (
    key: AnnotatorMessageKey,
    vars?: AnnotatorTranslationVars,
    localeOverride?: AnnotatorLocale,
): string => formatAnnotatorMessage(localeOverride ?? activeLocale.value, key, vars);

export const useAnnotatorLocale = (): {
    preference: Readonly<Ref<AnnotatorLocalePreference>>;
    locale: ComputedRef<AnnotatorLocale>;
    at: typeof at;
    t: typeof at;
    setPreference: typeof setAnnotatorLocalePreference;
} => ({
    preference: localePreference,
    locale: activeLocale,
    at,
    t: at,
    setPreference: setAnnotatorLocalePreference,
});

export const initAnnotatorLocaleSync = (): (() => void) => {
    const storage = chromeHost()?.storage;
    let disposed = false;

    const local = storage?.local;
    if (local) {
        void local.get([ANNOTATOR_LOCALE_STORAGE_KEY])
            .then((stored) => {
                if (disposed) {return;}
                if (ANNOTATOR_LOCALE_STORAGE_KEY in stored) {
                    setAnnotatorLocalePreference(
                        normalizeAnnotatorLocalePreference(stored[ANNOTATOR_LOCALE_STORAGE_KEY]),
                    );
                }
            })
            .catch(() => {
                // Keep detected default when extension storage is unavailable.
            });
    }

    const onChanged = storage?.onChanged;
    if (!onChanged) {
        return () => {
            disposed = true;
        };
    }

    const handler = (changes: Record<string, ChromeStorageChange>, areaName: string): void => {
        if (areaName !== 'local' || !(ANNOTATOR_LOCALE_STORAGE_KEY in changes)) {return;}
        setAnnotatorLocalePreference(
            normalizeAnnotatorLocalePreference(changes[ANNOTATOR_LOCALE_STORAGE_KEY].newValue),
        );
    };
    onChanged.addListener(handler);
    return () => {
        disposed = true;
        onChanged.removeListener(handler);
    };
};
