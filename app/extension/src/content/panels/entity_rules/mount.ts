import {createApp, watch} from 'vue';
import {
    createEntityRulesController,
    type EntityRulesControllerOptions,
} from './controller.js';
import EntityRulesPanel from './EntityRulesPanel.vue';
import css from './panel.css?inline';

export type EntityRulesBrowserUIOptions = EntityRulesControllerOptions & {
    launchers: HTMLElement;
    surface: HTMLElement;
    before?: Node | null;
};

export type EntityRulesBrowserUIHandle = {
    setVisible: (visible: boolean) => void;
    refresh: () => Promise<void>;
    close: () => Promise<void>;
    unmount: () => void;
};

export const mountEntityRulesBrowserUI = (
    options: EntityRulesBrowserUIOptions,
): EntityRulesBrowserUIHandle => {
    const {
        launchers: launcherContainer,
        surface,
        before,
        ...controllerOptions
    } = options;
    const documentRef = surface.ownerDocument;
    const style = documentRef.createElement('style');
    style.textContent = css;
    surface.appendChild(style);

    const host = documentRef.createElement('div');
    surface.appendChild(host);
    let teleportTarget = launcherContainer;
    let placeholder: HTMLDivElement | null = null;
    if (before) {
        placeholder = documentRef.createElement('div');
        launcherContainer.insertBefore(placeholder, before);
        teleportTarget = placeholder;
    }

    const controller = createEntityRulesController(controllerOptions);
    const app = createApp(EntityRulesPanel, {
        view: controller.view,
        launchers: teleportTarget,
        onLaunch: controller.launch,
        onClose: controller.close,
        onRefresh: controller.refresh,
        onOpen: controller.openDetail,
        onBack: controller.backToList,
        onSelect: controller.selectEntity,
        onTogglePreview: controller.togglePreview,
        onEdit: controller.editCurrent,
        onCreate: controller.createRule,
    });
    app.mount(host);

    const stopFocus = watch(
        () => controller.view.focusRequest,
        () => {
            if (controller.view.focusTarget === 'panel') {
                (host.querySelector<HTMLElement>('.rules-browser'))?.focus({preventScroll: true});
            } else if (controller.view.focusTarget === 'launcher') {
                (teleportTarget.querySelector<HTMLElement>('[data-rpa-rules-action="launch"]'))
                    ?.focus({preventScroll: true});
            }
        },
        {flush: 'post'},
    );
    const onDocumentKeyDown = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape' || !controller.handleEscapeKey()) {return;}
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    documentRef.addEventListener('keydown', onDocumentKeyDown, true);

    return {
        setVisible: controller.setVisible,
        refresh: controller.refresh,
        close: controller.close,
        unmount: () => {
            stopFocus();
            app.unmount();
            host.remove();
            style.remove();
            placeholder?.remove();
            documentRef.removeEventListener('keydown', onDocumentKeyDown, true);
            controller.unmount();
        },
    };
};
