import * as PIXI from 'pixi.js';
import { registerPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';

const WAVE_DISTORT_FRAG = `
precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform vec4 filterClamp;
uniform float uTime;
uniform float uStrength;

void main(void) {
  vec2 center = vec2(0.5, 0.5);
  vec2 delta = vTextureCoord - center;
  float dist = length(delta);

  float waveX = sin(vTextureCoord.y * 18.0 + uTime * 3.8) * 0.016
              + cos(vTextureCoord.y * 7.5 - uTime * 2.1) * 0.008;
  float waveY = cos(vTextureCoord.x * 15.0 - uTime * 3.1) * 0.012
              + sin(dist * 22.0 - uTime * 4.5) * 0.008;
  float pulse = 1.0 - 0.035 * uStrength * (0.5 + 0.5 * sin(uTime * 2.6));

  vec2 uv = center + delta * pulse + vec2(waveX, waveY) * uStrength;
  vec2 clampedUv = clamp(uv, filterClamp.xy, filterClamp.zw);

  float fringe = 0.005 * uStrength;
  vec2 rUv = clamp(uv + vec2(fringe, 0.0), filterClamp.xy, filterClamp.zw);
  vec2 bUv = clamp(uv - vec2(fringe, 0.0), filterClamp.xy, filterClamp.zw);

  float r = texture2D(uSampler, rUv).r;
  vec4 centerSample = texture2D(uSampler, clampedUv);
  float b = texture2D(uSampler, bUv).b;

  gl_FragColor = vec4(r, centerSample.g, b, centerSample.a);
}
`;

function createWaveDistortPerform() {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) {
    return {};
  }

  const tickerKey = `wave-distort-${Math.random().toString(36).slice(2, 8)}`;
  const filter = new PIXI.Filter(undefined, WAVE_DISTORT_FRAG, {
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
  const rampMs = 600;

  const tickerFn = () => {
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

registerPerform('waveDistort', { custom: createWaveDistortPerform });
