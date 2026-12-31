/** 模組依賴規則。路徑以 repo 根目錄為準。 */
module.exports = {
  forbidden: [
    {
      name: "core-is-pure",
      comment: "core 的規則是純函式：不得依賴 core 以外的任何東西（含 Node 內建模組與 npm 套件）。",
      severity: "error",
      from: { path: "^packages/core/src/", pathNot: "\\.test\\.ts$" },
      to: { pathNot: "^packages/core/src/" },
    },
    {
      name: "no-cross-app",
      comment: "apps 之間不得互相引用；共用的東西放進 packages。",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
    {
      name: "product-not-harness",
      comment: "產品程式不得引用 harness。",
      severity: "error",
      from: { path: "^(packages|apps)/" },
      to: { path: "^harness/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-unresolvable",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)(node_modules|dist|coverage|reports|\\.stryker-tmp|\\.wrangler)/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "default"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    },
  },
};
