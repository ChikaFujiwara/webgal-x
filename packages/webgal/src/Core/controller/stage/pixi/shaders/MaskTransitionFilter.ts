import * as PIXI from 'pixi.js';

const MASK_TRANSITION_VERT = `
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform vec4 inputSize;
uniform vec4 outputFrame;
uniform vec2 uStageSize;
varying vec2 vTextureCoord;
varying vec2 vMaskCoord;

void main(void) {
  vec2 stagePos = aVertexPosition * max(outputFrame.zw, vec2(0.0)) + outputFrame.xy;
  vec4 pos = vec4(stagePos, 0.0, 1.0);
  gl_Position = vec4((projectionMatrix * pos.xyw).xy, 0.0, 1.0);
  vTextureCoord = aVertexPosition * (outputFrame.zw * inputSize.zw);
  vMaskCoord = stagePos / max(uStageSize, vec2(1.0));
}
`;

const MASK_TRANSITION_FRAG = `
precision mediump float;
varying vec2 vTextureCoord;
varying vec2 vMaskCoord;
uniform sampler2D uSampler;
uniform sampler2D uMaskSampler;
uniform float uProgress;
uniform float uFeather;
uniform float uInvert;
uniform float uMaskReady;
uniform float uReverse;

void main(void) {
  vec4 color = texture2D(uSampler, vTextureCoord);
  float reveal;
  if (uMaskReady < 0.5) {
    reveal = clamp(uProgress, 0.0, 1.0);
  } else {
    float m = texture2D(uMaskSampler, clamp(vMaskCoord, 0.0, 1.0)).r;
    if (uInvert > 0.5) {
      m = 1.0 - m;
    }
    float f = max(0.001, uFeather);
    reveal = smoothstep(m, m + f, uProgress * (1.0 + f));
  }
  if (uReverse > 0.5) {
    reveal = 1.0 - reveal;
  }
  gl_FragColor = color * reveal;
}
`;

/**
 * Grayscale rule-mask wipe transition filter for backgrounds/layers.
 */
export class MaskTransitionFilter extends PIXI.Filter {
  public constructor(
    maskTexture: PIXI.Texture,
    stageWidth: number,
    stageHeight: number,
    invert = false,
    feather = 0.12,
    reverse = false,
  ) {
    super(MASK_TRANSITION_VERT, MASK_TRANSITION_FRAG, {
      uMaskSampler: maskTexture,
      uStageSize: [stageWidth, stageHeight],
      uProgress: 0,
      uFeather: feather,
      uInvert: invert ? 1 : 0,
      uMaskReady: maskTexture.baseTexture.valid ? 1 : 0,
      uReverse: reverse ? 1 : 0,
    });
    this.padding = 0;
  }

  public setProgress(progress: number, maskTexture: PIXI.Texture): void {
    this.uniforms.uProgress = Math.max(0, Math.min(1, progress));
    this.uniforms.uMaskReady = maskTexture.baseTexture.valid ? 1 : 0;
  }
}
