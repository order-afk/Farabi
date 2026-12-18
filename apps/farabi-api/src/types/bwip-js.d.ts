declare module "bwip-js" {
  export interface RenderOptions {
    bcid: string;
    text: string;
    scale?: number;
    height?: number;
    includetext?: boolean;
    backgroundcolor?: string;
    paddingwidth?: number;
    paddingheight?: number;
  }

  export function toBuffer(options: RenderOptions): Promise<Buffer>;

  const bwipjs: {
    toBuffer: typeof toBuffer;
  };
  export default bwipjs;
}
