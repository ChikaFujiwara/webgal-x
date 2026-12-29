import * as PIXI from 'pixi.js';
import { registerPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';

const TV_NOISE_FRAG = `
precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform vec4 filterClamp;
uniform float uTime;
uniform float uStrength;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main(void) {
  float band = floor(vTextureCoord.y * 90.0);
  float bandNoise = hash12(vec2(band, floor(uTime * 24.0)));
  float jitterMask = step(0.84, bandNoise);
  float jitter = (bandNoise - 0.92) * 0.08 * jitterMask * uStrength;

  vec2 uv = vec2(vTextureCoord.x + jitter, vTextureCoord.y);
  vec2 clampedUv = clamp(uv, filterClamp.xy, filterClamp.zw);

  float fringe = 0.0025 * uStrength;
  vec2 rUv = clamp(uv + vec2(fringe, 0.0), filterClamp.xy, filterClamp.zw);
  vec2 bUv = clamp(uv - vec2(fringe, 0.0), filterClamp.xy, filterClamp.zw);

  float r = texture2D(uSampler, rUv).r;
  vec4 centerSample = texture2D(uSampler, clampedUv);
  float b = texture2D(uSampler, bUv).b;
  vec3 col = vec3(r, centerSample.g, b);

  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma), 0.25 * uStrength);

  float scanline = 1.0 - 0.06 * uStrength * (0.5 + 0.5 * sin(vTextureCoord.y * 420.0 + uTime * 8.0));
  col *= scanline;

  float grain = (hash12(vTextureCoord * 480.0 + fract(uTime * 37.0) * 100.0) - 0.5) * 0.16 * uStrength;
  col = clamp(col + grain, 0.0, 1.0);

  gl_FragColor = vec4(col, centerSample.a);
}
`;

function createTvNoisePerform() {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) {
    return {};
  }

  const tickerKey = `tv-noise-${Math.random().toString(36).slice(2, 8)}`;
  const filter = new PIXI.Filter(undefined, TV_NOISE_FRAG, {
    uTime: 0,
    uStrength: 0,
  });
  filter.padding = 0;

  const mainContainer = pixiStage.mainStageContainer;
  const currentFilters = mainContainer.filters ? [...mainContainer.filters] : [];
  // Keep WebGALPixiContainer's internal alphaFilter at the end of the filter chain
  const insertAt = Math.max(0, currentFilters.length - 1);
  currentFilters.splice(insertAt, 0, filter);
  mainContainer.filters = currentFilters;

  let elapsedMs = 0;
  const rampMs = 220;
  let cleaned = false;

  const tickerFn = () => {
    if (cleaned) return;
    const deltaMs = pixiStage.currentApp?.ticker.deltaMS ?? 16.67;
    elapsedMs += Math.max(0, deltaMs);
    filter.uniforms.uTime = elapsedMs / 1000;
    filter.uniforms.uStrength = Math.min(1, elapsedMs / rampMs);
    pixiStage.requestRender();
  };

  pixiStage.registerAnimation(
    {
      setStartState: () => {},
      setEndState: () => {},
      tickerFunc: tickerFn,
    },
    tickerKey,
  );
  pixiStage.requestRender();

  return {
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      pixiStage.removeAnimation(tickerKey);
      if (mainContainer.filters) {
        const idx = mainContainer.filters.indexOf(filter);
        if (idx !== -1) {
          const nextFilters = [...mainContainer.filters];
          nextFilters.splice(idx, 1);
          mainContainer.filters = nextFilters;
        }
      }
      filter.destroy();
      pixiStage.requestRender();
    },
  };
}

registerPerform('tvNoise', { custom: createTvNoisePerform });
