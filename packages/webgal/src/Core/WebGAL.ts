import { WebgalCore } from '@/Core/webgalCore';
import { createLive2DDelegate } from '@/Core/plugin/optionalServices';

export const WebGAL = new WebgalCore();
export const Live2D = createLive2DDelegate(() => WebGAL.live2d);

// 调试，不调试给去掉
// @ts-ignore
// window.WebGAL = WebGAL;
