import { ALPHA_MODES, Geometry, Matrix, Mesh, Point, Program, Shader, State, Texture } from 'pixi.js';

const CROSS_DISSOLVE_VERT = `
attribute vec2 aVertexPosition;
attribute vec2 aOldUv;
attribute vec2 aNewUv;

uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;

varying vec2 vOldUv;
varying vec2 vNewUv;

void main(void) {
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
  vOldUv = aOldUv;
  vNewUv = aNewUv;
}
`;

const CROSS_DISSOLVE_FRAG = `
precision mediump float;

varying vec2 vOldUv;
varying vec2 vNewUv;

uniform sampler2D uTexOld;
uniform sampler2D uTexNew;
uniform vec4 uOldFrame;
uniform vec4 uNewFrame;
uniform float uOldNpm;
uniform float uNewNpm;
uniform float uOldAlpha;
uniform float uNewAlpha;
uniform float uProgress;
uniform float uWorldAlpha;

vec4 sampleRect(sampler2D tex, vec2 uv, vec4 frame, float npm) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec4(0.0);
  }
  vec2 realUv = frame.xy + uv * frame.zw;
  vec4 c = texture2D(tex, realUv);
  if (npm > 0.5) {
    c.rgb *= c.a;
  }
  return c;
}

void main(void) {
  vec4 cOld = sampleRect(uTexOld, vOldUv, uOldFrame, uOldNpm) * uOldAlpha;
  vec4 cNew = sampleRect(uTexNew, vNewUv, uNewFrame, uNewNpm) * uNewAlpha;
  gl_FragColor = mix(cOld, cNew, uProgress) * uWorldAlpha;
}
`;

let sharedProgram: Program | undefined;

function getSharedProgram(): Program {
  if (!sharedProgram) {
    sharedProgram = Program.from(CROSS_DISSOLVE_VERT, CROSS_DISSOLVE_FRAG);
  }
  return sharedProgram;
}

function getNormalizedFrame(texture: Texture): [number, number, number, number] {
  const bw = Math.max(1, texture.baseTexture.width);
  const bh = Math.max(1, texture.baseTexture.height);
  const { frame } = texture;
  return [frame.x / bw, frame.y / bh, frame.width / bw, frame.height / bh];
}

class FigureCrossDissolveShader extends Shader {
  public alpha = 1;

  public update(): void {
    this.uniforms.uWorldAlpha = this.alpha;
  }
}

export interface CrossDissolveRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface FigureCrossDissolveMeshOptions {
  oldTexture: Texture;
  newTexture: Texture;
  unionRect: CrossDissolveRect;
  newLocalToOldUv: Matrix;
  newLocalToNewUv: Matrix;
  oldAlpha?: number;
  newAlpha?: number;
}

/**
 * 单次 Draw Call 的 GPU 交叉溶解图元，不分配额外离屏 RenderTexture。
 */
export class FigureCrossDissolveMesh extends Mesh<FigureCrossDissolveShader> {
  public constructor(options: FigureCrossDissolveMeshOptions) {
    const { oldTexture, newTexture, unionRect, newLocalToOldUv, newLocalToNewUv, oldAlpha = 1, newAlpha = 1 } = options;

    const corners: Array<[number, number]> = [
      [unionRect.minX, unionRect.minY],
      [unionRect.maxX, unionRect.minY],
      [unionRect.maxX, unionRect.maxY],
      [unionRect.minX, unionRect.maxY],
    ];

    const positions: number[] = [];
    const oldUvs: number[] = [];
    const newUvs: number[] = [];
    const pIn = new Point();
    const pOld = new Point();
    const pNew = new Point();

    for (const [x, y] of corners) {
      positions.push(x, y);
      pIn.set(x, y);
      newLocalToOldUv.apply(pIn, pOld);
      newLocalToNewUv.apply(pIn, pNew);
      oldUvs.push(pOld.x, pOld.y);
      newUvs.push(pNew.x, pNew.y);
    }

    // PixiJS 6.5.10 Mesh.calculateVertices() / _calculateBounds() 固定读取 geometry.buffers[0] 作为顶点位置。
    const geometry = new Geometry()
      .addAttribute('aVertexPosition', positions, 2)
      .addAttribute('aOldUv', oldUvs, 2)
      .addAttribute('aNewUv', newUvs, 2)
      .addIndex([0, 1, 2, 0, 2, 3]);

    const shader = new FigureCrossDissolveShader(getSharedProgram(), {
      translationMatrix: new Float32Array(9),
      uTexOld: oldTexture,
      uTexNew: newTexture,
      uOldFrame: getNormalizedFrame(oldTexture),
      uNewFrame: getNormalizedFrame(newTexture),
      uOldNpm: oldTexture.baseTexture.alphaMode === ALPHA_MODES.NPM ? 1 : 0,
      uNewNpm: newTexture.baseTexture.alphaMode === ALPHA_MODES.NPM ? 1 : 0,
      uOldAlpha: oldAlpha,
      uNewAlpha: newAlpha,
      uProgress: 0,
      uWorldAlpha: 1,
    });

    super(geometry, shader, State.for2d());
  }

  public setProgress(progress: number): void {
    this.shader.uniforms.uProgress = Math.max(0, Math.min(1, progress));
  }
}
