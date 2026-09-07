import {createApp} from 'vue';
import {
    createCheckpointRecorderController,
    type CheckpointRecorderUIOptions,
    type CheckpointRecorderUIHandle,
} from './controller.js';
import CheckpointPanel from './CheckpointPanel.vue';
import css from './panel.css?inline';

export type {CheckpointRecorderUIOptions, CheckpointRecorderUIHandle};

export const mountCheckpointRecorderUI = (
    options: CheckpointRecorderUIOptions,
): CheckpointRecorderUIHandle => {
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

    const controller = createCheckpointRecorderController(controllerOptions);
    const app = createApp(CheckpointPanel, {
        view: controller.view,
        launchers: teleportTarget,
        onLaunch: controller.launch,
        onClose: controller.close,
        onStart: controller.start,
        onStop: controller.stop,
        onCancel: controller.cancel,
        onRestart: controller.restart,
        onSave: controller.save,
        onKindChange: controller.setKind,
        onEntityChange: controller.selectEntity,
        onNameChange: controller.setName,
        onOutputChange: controller.setOutputKind,
        onOperationChange: controller.setOperation,
        onRetryChange: controller.setRetryOriginal,
        onMappingChange: controller.setMapping,
    });
    app.mount(host);

    const onHeaderPointerDown = (event: PointerEvent): void => {
        if (event.button !== 0) {return;}
        const dock = host.querySelector('.checkpoint-recorder');
        const header = dock?.querySelector('header') as HTMLElement | null;
        if (!dock || !header?.contains(event.target as Node)) {return;}
        if (event.target === header.querySelector('button')) {return;}
        const rect = dock.getBoundingClientRect();
        if (!controller.startDrag({
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            left: rect.left,
            top: rect.top,
        })) {return;}
        header.setPointerCapture(event.pointerId);
        event.preventDefault();
    };
    const onHeaderPointerMove = (event: PointerEvent): void => {
        const dock = host.querySelector('.checkpoint-recorder');
        if (!dock) {return;}
        const rect = dock.getBoundingClientRect();
        const windowRef = documentRef.defaultView;
        controller.moveDrag({
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            width: rect.width,
            height: rect.height,
            viewportWidth: windowRef?.innerWidth ?? 0,
            viewportHeight: windowRef?.innerHeight ?? 0,
        });
    };
    const onHeaderPointerUp = (event: PointerEvent): void => {
        controller.endDrag(event.pointerId);
        const header = host.querySelector('.checkpoint-recorder header');
        if (header?.hasPointerCapture(event.pointerId)) {header.releasePointerCapture(event.pointerId);}
    };
    host.addEventListener('pointerdown', onHeaderPointerDown);
    host.addEventListener('pointermove', onHeaderPointerMove);
    host.addEventListener('pointerup', onHeaderPointerUp);
    host.addEventListener('pointercancel', onHeaderPointerUp);

    const onDocumentKeyDown = (event: KeyboardEvent): void => {
        if (event.key !== 'Escape' || !controller.handleEscapeKey()) {return;}
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    documentRef.addEventListener('keydown', onDocumentKeyDown, true);

    return {
        setVisible: controller.setVisible,
        onPageChanged: controller.onPageChanged,
        unmount: () => {
            app.unmount();
            host.removeEventListener('pointerdown', onHeaderPointerDown);
            host.removeEventListener('pointermove', onHeaderPointerMove);
            host.removeEventListener('pointerup', onHeaderPointerUp);
            host.removeEventListener('pointercancel', onHeaderPointerUp);
            host.remove();
            style.remove();
            placeholder?.remove();
            documentRef.removeEventListener('keydown', onDocumentKeyDown, true);
            controller.unmount();
        },
        begin: controller.begin,
        stop: async () => {
            if (controller.view.phase === 'recording') {await controller.stop();}
        },
        save: async () => {
            if (controller.view.phase === 'review') {return await controller.save();}
            return false;
        },
        cancel: async () => {
            if (controller.view.phase === 'setup') {controller.close(); return;}
            if (controller.view.phase === 'recording' || controller.view.phase === 'review') {
                await controller.cancel();
            }
        },
    };
};
