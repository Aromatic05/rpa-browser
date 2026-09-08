/**
 * Durable identity codec for native Agent Conversation branches.
 *
 * The persisted string shape is intentionally owned here. Product layers
 * provide a root conversation id and an opaque branch id; they must not rely
 * on the marker used to keep branch leaves inside one Pi SessionManager tree.
 */
const BRANCH_MARKER = ':branch:';

export const createAgentConversationBranchId = (
    rootConversationId: string,
    branchId: string,
): string => `${rootConversationId}${BRANCH_MARKER}${branchId}`;

export const agentConversationRootId = (conversationId: string): string => {
    const index = conversationId.indexOf(BRANCH_MARKER);
    return index < 0 ? conversationId : conversationId.slice(0, index);
};
