declare module '*.vue' {
    const component: import('vue').DefineComponent;
    export default component;
}

declare module '*.css?inline' {
    const css: string;
    export default css;
}
