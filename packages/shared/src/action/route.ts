const ROUTE_PREFIX = /^[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*$/u;

export type PrefixRouteMatch = Readonly<{
    prefix: string;
    operation: string;
}>;

export type PrefixRouteHandler<TInput, TResult> = (
    input: TInput,
    match: PrefixRouteMatch,
) => TResult | Promise<TResult>;

export type PrefixRouteDefinition<TInput, TResult> = Readonly<{
    prefix: string;
    handle: PrefixRouteHandler<TInput, TResult>;
}>;

export type PrefixRouteSnapshot<TInput, TResult> = Readonly<{
    routes: readonly PrefixRouteDefinition<TInput, TResult>[];
}>;

const matchesPrefix = (name: string, prefix: string): boolean =>
    name === prefix || name.startsWith(`${prefix}.`);

const operationAfter = (name: string, prefix: string): string =>
    name === prefix ? '' : name.slice(prefix.length + 1);

export const createPrefixRouteSnapshot = <TInput, TResult>(
    definitions: readonly PrefixRouteDefinition<TInput, TResult>[],
): PrefixRouteSnapshot<TInput, TResult> => {
    const seen = new Set<string>();
    const routes = definitions.map((definition) => {
        const prefix = definition.prefix.trim();
        if (!ROUTE_PREFIX.test(prefix)) {throw new Error(`invalid route prefix: ${definition.prefix}`);}
        if (seen.has(prefix)) {throw new Error(`duplicate route prefix: ${prefix}`);}
        seen.add(prefix);
        return Object.freeze({prefix, handle: definition.handle});
    });
    routes.sort((left, right) => right.prefix.length - left.prefix.length || left.prefix.localeCompare(right.prefix));
    return Object.freeze({routes: Object.freeze(routes)});
};

export const resolvePrefixRoute = <TInput, TResult>(
    snapshot: PrefixRouteSnapshot<TInput, TResult>,
    name: string,
): Readonly<{definition: PrefixRouteDefinition<TInput, TResult>; match: PrefixRouteMatch}> | null => {
    for (const definition of snapshot.routes) {
        if (!matchesPrefix(name, definition.prefix)) {continue;}
        return {
            definition,
            match: Object.freeze({
                prefix: definition.prefix,
                operation: operationAfter(name, definition.prefix),
            }),
        };
    }
    return null;
};

export const dispatchPrefixRoute = async <TInput, TResult>(
    snapshot: PrefixRouteSnapshot<TInput, TResult>,
    name: string,
    input: TInput,
): Promise<TResult | null> => {
    const resolved = resolvePrefixRoute(snapshot, name);
    if (!resolved) {return null;}
    return await resolved.definition.handle(input, resolved.match);
};
