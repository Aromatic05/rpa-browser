// eslint.config.mjs
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import importPlugin from "eslint-plugin-import";

// Workbench package boundaries, enforced on the package-aligned directories
// under app/extension/src before they are promoted to real packages.
// Layer order (higher may import lower): app(entry/start) -> runtime(content/
// background/actions) -> script|pages -> shell -> ui -> contracts. annotator
// is an island; shared is the runtime-shared base that imports nothing.
const extSrc = (p) => `**/app/extension/src/${p}`;
const EXT = {
    contracts: "**/packages/extension-contracts/src/**",
    ui: "**/packages/workbench-ui/src/**",
    shell: "**/packages/workbench-shell/src/**",
    script: "**/packages/workbench-script/src/**",
    pages: "**/packages/workbench-pages/src/**",
    content: extSrc("content/**"),
    background: extSrc("background/**"),
    actions: extSrc("actions/**"),
    annotator: extSrc("annotator/**"),
    entry: extSrc("entry/**"),
    start: extSrc("start/**"),
    shared: extSrc("shared/**"),
    host: [extSrc("product_ui.ts"), extSrc("workbenchPages.ts")]
};
const workbenchBoundaryZones = [
    { target: EXT.contracts, from: [EXT.ui, EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.ui, from: [EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.shell, from: [EXT.script, EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.script, from: [EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.pages, from: [EXT.script, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.annotator, from: [EXT.contracts, EXT.ui, EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.entry, EXT.start, ...EXT.host] },
    { target: EXT.shared, from: [EXT.contracts, EXT.ui, EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start, ...EXT.host] },
    { target: EXT.background, from: [EXT.contracts, EXT.ui, EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.annotator, EXT.entry, EXT.start, ...EXT.host] },
    { target: EXT.actions, from: [EXT.contracts, EXT.ui, EXT.shell, EXT.script, EXT.pages, EXT.content, EXT.background, EXT.annotator, EXT.entry, EXT.start, EXT.shared, ...EXT.host] },
    { target: EXT.content, from: [EXT.background, EXT.actions, EXT.annotator, EXT.entry, EXT.start] }
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.dist/**",
      "**/build/**",
      "**/coverage/**",
      "**/.runner-dist/**",
      "**/.runner-hot/**",
      "**/.mcp-hot/**",
      "**/.mcp-**/**",
      "**/.user-**/**",
      "**/.artifacts/**",
      "**/.playwright/**",
      "**/playwright-report/**",
      "**/test-results/**",
      "**/docs/**",
      // sample/demo/test-case fixtures: skip lint to keep signal focused on runtime code
      "app/agent/tests/**",
      "app/agent/tests/integration/scenarios/**",
      "app/agent/scripts/**",
      "app/agent/debug/snapshot-viewer/**",
      // Generated Tree-sitter grammar package; its DSL globals are provided by
      // tree-sitter-cli and are not ordinary Node/TypeScript runtime code.
      "app/agent/tree-sitter-rpa-dsl/**",
      "app/agent/src/demo/**",
      "packages/executor/src/runner/demo/**",
      "packages/executor/src/runner/trace/demo/**",
      // Restored pre-V2 Vue annotator is verified by vue-tsc and its original component suite.
      // Keep its source unchanged instead of rewriting the historical interaction implementation
      // to satisfy rules introduced after the files were accidentally removed.
      "app/extension/src/annotator/__tests__/**",
      "app/extension/src/content/__tests__/**",
      "app/extension/src/annotator/canvas/**",
      "app/extension/src/annotator/labels/**",
      "app/extension/src/annotator/layout/**",
      "app/extension/src/annotator/picking/**",
      "app/extension/src/annotator/protocol/**",
      "app/extension/src/annotator/recommend/**",
      "app/extension/src/annotator/state/**",
      "app/extension/src/annotator/keyboard.ts",
      "app/extension/src/annotator/main.ts",
      "app/extension/src/annotator/mount.ts",
      "app/extension/src/annotator/styles.ts",
      "app/extension/src/annotator/types.ts",
      "app/extension/src/annotator/visual_ids.ts",
      "app/extension/vite.config.ts",
      "app/extension/src/content/product_mount_bundle.ts",
      "**/*.bundle.js",
      "**/*.d.ts"
    ]
  },

  // JS 基础推荐
  js.configs.recommended,

  // 通用 JS / TS 规则
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module"
    },
    rules: {
      "no-debugger": "error",
      "no-alert": "error",
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-var": "error",
      "prefer-const": "error",
      "object-shorthand": ["error", "always"],
      "eqeqeq": ["error", "always"],
      "curly": ["error", "all"],
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_"
        }
      ]
    }
  },

  // TS 推荐规则
  ...tseslint.configs.recommended,

  // TS 严格规则（不含类型信息）
  ...tseslint.configs.strict,

  // TS 基于类型信息的推荐规则
  ...tseslint.configs.recommendedTypeChecked,

  // TS 基于类型信息的严格规则
  ...tseslint.configs.strictTypeChecked,

  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        // 更推荐这种方式，少写 project 路径，和编辑器的类型服务更一致
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      // 关闭基础版，改用 TS 版
      "no-unused-vars": "off",
      "no-use-before-define": "off",

      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_"
        }
      ],
      "@typescript-eslint/no-use-before-define": [
        "error",
        {
          functions: false,
          classes: true,
          // this codebase has many forward references for helpers/constants;
          // keep class checks only to avoid overwhelming false-positive volume.
          variables: false,
          typedefs: false
        }
      ],

      // 比你原来明显更严格：any 不再直接放开
      "@typescript-eslint/no-explicit-any": "warn",

      // 边界类型建议收紧；如果你觉得太烦可以先改成 warn
      "@typescript-eslint/explicit-module-boundary-types": "warn",

      // Promise / async 安全
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        {
          checksVoidReturn: {
            attributes: false
          }
        }
      ],
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/require-await": "error",
      "@typescript-eslint/return-await": ["error", "always"],

      // 不安全类型流动
      "@typescript-eslint/no-unsafe-assignment": "warn",
      "@typescript-eslint/no-unsafe-member-access": "warn",
      "@typescript-eslint/no-unsafe-call": "warn",
      "@typescript-eslint/no-unsafe-return": "warn",
      "@typescript-eslint/no-unsafe-argument": "warn",

      // 其它常见工程约束
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unnecessary-condition": [
        "warn",
        { allowConstantLoopConditions: true }
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports",
          fixStyle: "inline-type-imports"
        }
      ],
      "@typescript-eslint/consistent-type-exports": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/prefer-nullish-coalescing": "warn",
      "@typescript-eslint/prefer-optional-chain": "warn"
    }
  },

  // 纯 JS 文件不要跑 type-checked 规则
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked]
  },

  // browser extension runtime globals
  {
    files: [
      "app/extension/**/*.{ts,tsx,js,jsx,mjs,cjs}",
      "packages/extension-contracts/src/**/*.{ts,tsx,js,jsx,mjs,cjs}",
      "packages/workbench-*/src/**/*.{ts,tsx,js,jsx,mjs,cjs}"
    ],
    languageOptions: {
      globals: {
        chrome: "readonly",
        console: "readonly",
        document: "readonly",
        window: "readonly",
        navigator: "readonly",
        location: "readonly",
        URL: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        queueMicrotask: "readonly"
      }
    },
    rules: {
      // @types/chrome 标注了大量 deprecated，不适合作为 MV3 extension 的阻塞规则
      "@typescript-eslint/no-deprecated": "off"
    }
  },

  // Workbench package boundaries (see EXT zones above). Tests are exempt:
  // harness wiring intentionally crosses package lines.
  {
    files: [
      "app/extension/src/**/*.ts",
      "packages/extension-contracts/src/**/*.ts",
      "packages/workbench-*/src/**/*.ts"
    ],
    plugins: { import: importPlugin },
    settings: {
      "import/resolver": {
        typescript: { project: "app/extension/tsconfig.json" }
      }
    },
    rules: {
      "import/no-restricted-paths": ["error", { zones: workbenchBoundaryZones }]
    }
  },
  {
    files: [
      "app/extension/src/**/__tests__/**/*.ts",
      "app/extension/src/**/*.test.ts",
      "packages/extension-contracts/src/**/__tests__/**/*.ts",
      "packages/extension-contracts/src/**/*.test.ts",
      "packages/workbench-*/src/**/__tests__/**/*.ts",
      "packages/workbench-*/src/**/*.test.ts"
    ],
    rules: {
      "import/no-restricted-paths": "off"
    }
  },

  // Vite configuration files are tooling entrypoints outside the extension runtime tsconfig.
  {
    files: ["app/extension/vite*.config.ts"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: {
        __dirname: "readonly"
      }
    }
  },

  // build scripts run in node context
  {
    files: ["**/build.mjs"],
    languageOptions: {
      globals: {
        URL: "readonly",
        process: "readonly"
      }
    }
  },

  // these paths are intentionally outside agent/tsconfig include set
  {
    files: [
      "app/agent/scripts/**/*.{ts,tsx}",
      "app/agent/tests/**/*.{ts,tsx}",
      "app/agent/debug/snapshot-viewer/**/*.{ts,tsx}"
    ],
    extends: [tseslint.configs.disableTypeChecked]
  },

  {
    files: ["app/extension/src/script/*.test.ts"],
    extends: [tseslint.configs.disableTypeChecked]
  },

  // The legacy annotator compatibility boundary validates dynamic V1-shaped payloads.
  // TypeScript narrows several defensive runtime checks as unnecessary, but they are
  // required at this external protocol boundary.
  {
    files: ["packages/executor/src/runner/annotator/legacy.ts"],
    rules: {
      "@typescript-eslint/no-unnecessary-condition": "off"
    }
  },

  // agent runtime uses async-compatible handler signatures and rich string interpolation
  {
    files: ["packages/control/src/actions/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/require-await": "off"
    }
  },
  {
    files: ["app/agent/src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unnecessary-type-conversion": "warn",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/only-throw-error": "off",
      "@typescript-eslint/use-unknown-in-catch-callback-variable": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/await-thenable": "off",
      "@typescript-eslint/no-dynamic-delete": "off",
      "@typescript-eslint/no-implied-eval": "off",
      "@typescript-eslint/return-await": "off",
      "@typescript-eslint/prefer-nullish-coalescing": "off",
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        {
          allowNumber: true,
          allowBoolean: true,
          allowNullish: true
        }
      ]
    }
  },

  // 测试文件稍微放宽一点
  {
    files: [
      "**/*.test.{ts,tsx,js,jsx}",
      "**/*.spec.{ts,tsx,js,jsx}",
      "**/tests/**/*.{ts,tsx,js,jsx}"
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/require-await": "off"
    }
  }
);
