/**
 * .env.* 以文本形式导入（Bun 的 import attribute），TypeScript 不认识这两个扩展名。见 config.ts。
 */
declare module "*.development" {
  const text: string;
  export default text;
}

declare module "*.production" {
  const text: string;
  export default text;
}
