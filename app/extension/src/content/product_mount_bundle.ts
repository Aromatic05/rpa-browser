import {mountCheckpointRecorderUI} from './panels/checkpoint/mount.js';
import {
    buildAuthoringBridge as buildAuthoringBridgeImpl,
    mountProductFromContent as mountProductFromContentImpl,
    type BuildAuthoringBridgeResult,
    type ProductMountHandle,
    type ProductMountOptions,
} from './product_mount.js';
import type {AuthoringActionNotice} from './product_controller.js';

export type ProductMountBundleOptions = Omit<ProductMountOptions, 'mountCheckpointRecorderImpl'>;

export const mountProductFromContent = (opts: ProductMountBundleOptions): ProductMountHandle =>
    mountProductFromContentImpl({...opts, mountCheckpointRecorderImpl: mountCheckpointRecorderUI});

export const buildAuthoringBridge = (
    options: ProductMountBundleOptions,
    notify: (notice: AuthoringActionNotice) => void,
): BuildAuthoringBridgeResult =>
    buildAuthoringBridgeImpl({...options, mountCheckpointRecorderImpl: mountCheckpointRecorderUI}, notify);
