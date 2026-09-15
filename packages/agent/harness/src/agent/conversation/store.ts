import crypto from 'node:crypto';
import path from 'node:path';
import {SessionManager, type SessionEntry} from '@earendil-works/pi-coding-agent';
import {agentConversationRootId} from './identity';

const CONVERSATION_POINTER_TYPE = 'rpa-browser.conversation-pointer';
const TURN_LINK_TYPE = 'rpa-browser.turn-link';

export type AgentConversation = Readonly<{
    conversationId: string;
    /** Pi owns durable messages, compaction, model changes, and the branch tree. */
    sessionManager: SessionManager;
    /** Pi session identity forwarded to cache-aware providers. */
    modelSessionId: string;
    /** Capture the Pi leaf immediately before a product turn starts. */
    beginTurn: (turnId: string) => void;
    /** Advance this product branch to the current native Pi leaf without inventing a product turn. */
    syncHead: () => string;
    /** Link the product turn to the actual Pi entry range and advance this branch head. */
    completeTurn: (turnId: string) => string;
}>;

export type AgentConversationForkInput = Readonly<{
    sourceConversationId: string;
    targetConversationId: string;
    /** Fork immediately before this product turn's first Pi message. */
    beforeTurnId?: string;
    /** Fork after this product turn's final Pi message. */
    throughTurnId?: string;
}>;

export type AgentConversationStore = Readonly<{
    open: (conversationId: string) => Promise<AgentConversation>;
    fork: (input: AgentConversationForkInput) => Promise<AgentConversation>;
}>;

export type AgentConversationStoreOptions = Readonly<{
    workspace: string;
    dataDir?: string;
}>;

type ConversationPointer = Readonly<{conversationId: string}>;
type TurnLink = Readonly<{
    conversationId: string;
    turnId: string;
    beforeEntryId: string | null;
    afterEntryId: string | null;
}>;

type ChatTree = {
    manager: SessionManager;
    conversationLeaves: Map<string, string>;
    turnLinks: Map<string, TurnLink>;
    pendingTurns: Map<string, string | null>;
};

type ChatForest = {
    /**
     * Normally a Chat owns one native Pi tree. Older builds selected persisted
     * sessions by process cwd, so a moved entrypoint could accidentally create
     * several physical files with the same deterministic session id. Keep
     * those fragments addressable until their product branches are naturally
     * superseded instead of hiding older turn boundaries behind the newest
     * file.
     */
    trees: ChatTree[];
};

const sessionIdFor = (workspace: string, chatId: string): string =>
    `rpa-${crypto.createHash('sha256').update(workspace).update('\0').update(chatId).digest('hex').slice(0, 32)}`;

const customData = (entry: SessionEntry, customType: string): Readonly<Record<string, unknown>> | null =>
    entry.type === 'custom' && entry.customType === customType && entry.data !== null && typeof entry.data === 'object'
        ? entry.data as Readonly<Record<string, unknown>>
        : null;

const reconstructMetadata = (manager: SessionManager): Pick<ChatTree, 'conversationLeaves' | 'turnLinks'> => {
    const conversationLeaves = new Map<string, string>();
    const turnLinks = new Map<string, TurnLink>();
    for (const entry of manager.getEntries()) {
        const pointer = customData(entry, CONVERSATION_POINTER_TYPE);
        if (pointer && typeof pointer.conversationId === 'string') {conversationLeaves.set(pointer.conversationId, entry.id);}
        const turn = customData(entry, TURN_LINK_TYPE);
        if (
            turn
            && typeof turn.conversationId === 'string'
            && typeof turn.turnId === 'string'
            && (typeof turn.beforeEntryId === 'string' || turn.beforeEntryId === null)
            && (typeof turn.afterEntryId === 'string' || turn.afterEntryId === null)
        ) {
            const link: TurnLink = Object.freeze({
                conversationId: turn.conversationId,
                turnId: turn.turnId,
                beforeEntryId: turn.beforeEntryId,
                afterEntryId: turn.afterEntryId,
            });
            turnLinks.set(link.turnId, link);
            conversationLeaves.set(turn.conversationId, entry.id);
        }
    }
    return {conversationLeaves, turnLinks};
};

const activateLeaf = (manager: SessionManager, leafId: string | null): void => {
    if (leafId === null) {manager.resetLeaf();}
    else {manager.branch(leafId);}
};

const createConversation = (tree: ChatTree, conversationId: string): AgentConversation => {
    const activate = (): void => {
        const leaf = tree.conversationLeaves.get(conversationId);
        if (leaf) {tree.manager.branch(leaf);}
    };
    return Object.freeze({
        conversationId,
        sessionManager: tree.manager,
        modelSessionId: tree.manager.getSessionId(),
        beginTurn: (turnId) => {
            activate();
            const existing = tree.turnLinks.get(turnId);
            if (existing) {
                tree.pendingTurns.set(turnId, existing.beforeEntryId);
                return;
            }
            tree.pendingTurns.set(turnId, tree.manager.getLeafId());
        },
        syncHead: () => {
            const id = tree.manager.appendCustomEntry(CONVERSATION_POINTER_TYPE, {conversationId} satisfies ConversationPointer);
            tree.conversationLeaves.set(conversationId, id);
            return id;
        },
        completeTurn: (turnId) => {
            const beforeEntryId = tree.pendingTurns.get(turnId) ?? tree.turnLinks.get(turnId)?.beforeEntryId ?? null;
            const afterEntryId = tree.manager.getLeafId();
            const data: TurnLink = {conversationId, turnId, beforeEntryId, afterEntryId};
            const id = tree.manager.appendCustomEntry(TURN_LINK_TYPE, data);
            tree.pendingTurns.delete(turnId);
            tree.turnLinks.set(turnId, data);
            tree.conversationLeaves.set(conversationId, id);
            return id;
        },
    });
};

const ensureMainPointer = (tree: ChatTree, conversationId: string): void => {
    if (tree.conversationLeaves.has(conversationId)) {return;}
    const id = tree.manager.appendCustomEntry(CONVERSATION_POINTER_TYPE, {conversationId} satisfies ConversationPointer);
    tree.conversationLeaves.set(conversationId, id);
};

const treeFromManager = (manager: SessionManager): ChatTree => {
    const metadata = reconstructMetadata(manager);
    return {...metadata, manager, pendingTurns: new Map()};
};

const conversationTree = (forest: ChatForest, conversationId: string): ChatTree | undefined =>
    forest.trees.find((tree) => tree.conversationLeaves.has(conversationId));

const branchContainsEntry = (manager: SessionManager, leafId: string, entryId: string): boolean => {
    const entries = new Map(manager.getEntries().map((entry) => [entry.id, entry]));
    let cursor: string | null = leafId;
    const visited = new Set<string>();
    while (cursor !== null && !visited.has(cursor)) {
        if (cursor === entryId) {return true;}
        visited.add(cursor);
        cursor = entries.get(cursor)?.parentId ?? null;
    }
    return false;
};

const boundaryTree = (
    forest: ChatForest,
    conversationId: string,
    turnId: string,
): ChatTree | undefined => forest.trees.find((tree) => {
    const sourceLeaf = tree.conversationLeaves.get(conversationId);
    if (!sourceLeaf) {return false;}
    const link = tree.turnLinks.get(turnId);
    if (!link) {return false;}
    if (link.conversationId === conversationId) {return true;}
    // A Product branch copies visible prefix turns without rewriting their
    // durable Pi turn-link ownership. Such an inherited turn is a valid fork
    // boundary only when its completed message range is actually an ancestor
    // of the selected conversation leaf. This admits branch-of-branch edits
    // while rejecting turns that exist only on a sibling branch in the same
    // native Pi session tree.
    return link.afterEntryId !== null && branchContainsEntry(tree.manager, sourceLeaf, link.afterEntryId);
});

const createStore = (options: AgentConversationStoreOptions): AgentConversationStore => {
    const cwd = process.cwd();
    const sessionDir = options.dataDir
        ? path.join(path.resolve(options.dataDir), 'workspaces', encodeURIComponent(options.workspace), 'pi-sessions')
        : undefined;
    const forests = new Map<string, Promise<ChatForest>>();

    const loadForest = (chatId: string): Promise<ChatForest> => {
        const existing = forests.get(chatId);
        if (existing) {return existing;}
        const created = (async (): Promise<ChatForest> => {
            const id = sessionIdFor(options.workspace, chatId);
            let trees: ChatTree[];
            if (!sessionDir) {
                trees = [treeFromManager(SessionManager.inMemory(cwd, {id}))];
            } else {
                // sessionDir is already scoped by workspace. Do not filter it
                // again by process cwd: the agent entrypoint may move while the
                // Chat identity and its Pi session must remain durable.
                const found = (await SessionManager.listAll(sessionDir)).filter((candidate) => candidate.id === id);
                trees = found.length > 0
                    ? found.map((candidate) => treeFromManager(SessionManager.open(candidate.path, sessionDir, cwd)))
                    : [treeFromManager(SessionManager.create(cwd, sessionDir, {id}))];
            }
            if (!trees.some((tree) => tree.conversationLeaves.has(chatId))) {
                ensureMainPointer(trees[0]!, chatId);
            }
            return {trees};
        })();
        forests.set(chatId, created);
        created.catch(() => {forests.delete(chatId);});
        return created;
    };

    const open = async (conversationId: string): Promise<AgentConversation> => {
        const forest = await loadForest(agentConversationRootId(conversationId));
        const tree = conversationTree(forest, conversationId);
        const leaf = tree?.conversationLeaves.get(conversationId);
        if (!leaf) {throw new Error(`conversation branch not found: ${conversationId}`);}
        if (!tree) {throw new Error(`conversation tree not found: ${conversationId}`);}
        tree.manager.branch(leaf);
        return createConversation(tree, conversationId);
    };

    const fork = async (input: AgentConversationForkInput): Promise<AgentConversation> => {
        if (input.beforeTurnId && input.throughTurnId) {throw new Error('conversation fork accepts only one turn boundary');}
        const sourceChatId = agentConversationRootId(input.sourceConversationId);
        if (agentConversationRootId(input.targetConversationId) !== sourceChatId) {
            throw new Error('conversation fork must stay inside one Chat session tree');
        }
        const forest = await loadForest(sourceChatId);
        if (forest.trees.some((tree) => tree.conversationLeaves.has(input.targetConversationId))) {
            throw new Error(`conversation already exists: ${input.targetConversationId}`);
        }
        const boundaryTurnId = input.beforeTurnId ?? input.throughTurnId;
        const tree = boundaryTurnId
            ? boundaryTree(forest, input.sourceConversationId, boundaryTurnId)
            : conversationTree(forest, input.sourceConversationId);
        const sourceLeaf = tree?.conversationLeaves.get(input.sourceConversationId);
        if (!sourceLeaf) {throw new Error(`conversation not found: ${input.sourceConversationId}`);}
        if (!tree) {throw new Error(`conversation tree not found: ${input.sourceConversationId}`);}

        let forkLeaf: string | null = sourceLeaf;
        if (boundaryTurnId) {
            const link = tree.turnLinks.get(boundaryTurnId);
            if (!link) {throw new Error(`conversation turn link not found: ${boundaryTurnId}`);}
            forkLeaf = input.beforeTurnId ? link.beforeEntryId : link.afterEntryId;
        }
        activateLeaf(tree.manager, forkLeaf);
        const id = tree.manager.appendCustomEntry(CONVERSATION_POINTER_TYPE, {
            conversationId: input.targetConversationId,
        } satisfies ConversationPointer);
        tree.conversationLeaves.set(input.targetConversationId, id);
        return createConversation(tree, input.targetConversationId);
    };

    return Object.freeze({open, fork});
};

export const createAgentConversationStore = (options: AgentConversationStoreOptions): AgentConversationStore =>
    createStore(options);
