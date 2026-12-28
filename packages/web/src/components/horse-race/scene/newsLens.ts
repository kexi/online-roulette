import { PerspectiveCamera, ShaderMaterial, Vector2, WebGLRenderTarget } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { broadcastCocScale } from "./postprocess";

// デスク上の指、シャツと襟の数 mm の隙間は、スタジオ全体のシャドウマップで
// 解像できない。カメラの深度で遮蔽を補い、同じ深度でレンズのぼけを求める。
const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  uniform highp sampler2D sceneDepth;
  uniform vec2 clip, plane;
  uniform float focus, aperture;
  float depthAt(vec2 uv) {
    float d = texture2D(sceneDepth,uv).r;
    return clip.x*clip.y / (clip.y + d*(clip.x-clip.y));
  }
  vec3 pointAt(vec2 uv) {
    return vec3((uv-.5)*plane,-1.)*depthAt(uv);
  }
  vec3 tangent(vec2 direction,vec3 center) {
    vec3 lo=center-pointAt(vUv-direction), hi=pointAt(vUv+direction)-center;
    // 肌と襟の境界だけは手前の面をまたがない。滑らかな面では両側を使う。
    vec3 stable = abs(hi.z) < abs(lo.z) ? hi : lo;
    float jump = abs(hi.z-lo.z) / max(.0001,length(stable));
    return mix((hi+lo)*.5,stable,smoothstep(.15,.65,jump));
  }
  const mat2 turn=mat2(-.737369,.67549,-.67549,-.737369);
  float shadow(vec2 px, float z) {
    vec3 p=vec3((vUv-.5)*plane,-1.)*z;
    vec2 span=px*clamp(.0014/(z*plane.y*px.y),1.,4.);
    vec3 n=normalize(cross(tangent(vec2(span.x,0.),p),tangent(vec2(0.,span.y),p)));
    float accumulated=0.;
    // 固定方向で襟の凹凸を拾うと、首にフリルと同じ形の影が何段も出る。
    float phase=6.283185*fract(52.982*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    vec2 axis=vec2(cos(phase),sin(phase));
    float sampleWidth=z*plane.y*px.y;
    const int taps=24;
    for(int i=0;i<taps;i++) {
      float r=(float(i)+.5)/float(taps);
      float radius=1.38+min(33.,.035/sampleWidth)*r*r;
      vec3 d=pointAt(vUv+px*round(radius*axis))-p;
      float length2=dot(d,d);
      float horizon=max(0.,dot(n,d)-.00015)*inversesqrt(length2+2.e-7);
      accumulated+=max(0.,horizon-.105) * (1.-smoothstep(.00008,.0022,length2));
      axis=turn*axis;
    }
    return clamp(accumulated*(2.2/float(taps)),0.,.59);
  }
  vec3 lens(vec2 px,float z,vec3 base) {
    float radius=aperture*max(0.,z-focus-.19)/z;
    float blur=min(radius/px.y,12.);
    if(blur<.55) return base;
    vec2 axis=vec2(1.,0.);
    float weight=1.;
    vec3 total=base;
    for(int i=0;i<20;i++) {
      vec2 uv=vUv+axis*sqrt((float(i)+.5)/20.)*px*blur;
      // 前景の髪や肩を後ろのビジョンににじませない。
      float w=smoothstep(focus+.12,focus+.45,depthAt(uv));
      total+=w*texture2D(tDiffuse,uv).rgb;
      weight+=w;
      axis=turn*axis;
    }
    return mix(base,total/weight,smoothstep(.55,1.3,blur));
  }
  void main() {
    vec4 src=texture2D(tDiffuse,vUv);
    vec2 px=1./vec2(textureSize(tDiffuse,0));
    float z=depthAt(vUv);
    vec3 color=src.rgb;
    if(z<focus+.55) {
      color*=1.-shadow(px,z)*vec3(.88,.97,1.);
    }
    if(aperture>0.) color=lens(px,z,color);
    gl_FragColor=vec4(color,src.a);
  }
`;

export class NewsLens extends ShaderPass {
  constructor() {
    super(
      new ShaderMaterial({
        name: "NewsLens",
        uniforms: {
          tDiffuse: { value: null },
          sceneDepth: { value: null },
          clip: { value: new Vector2() },
          plane: { value: new Vector2() },
          focus: { value: 0 },
          aperture: { value: 0 },
        },
        depthWrite: false,
        depthTest: false,
        vertexShader: `varying vec2 vUv;
      void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader,
      })
    );
  }

  setCamera(camera: PerspectiveCamera, source: WebGLRenderTarget, focus: number, preview: boolean) {
    const u = this.uniforms;
    u.sceneDepth.value = source.depthTexture;
    u.clip.value.set(camera.near, camera.far);
    const h = 2 / camera.projectionMatrix.elements[5];
    u.plane.value.set(h * camera.aspect, h);
    u.focus.value = focus;
    // 形状の検査時には後頭部やつま先も解像したままにする。
    u.aperture.value = preview ? 0 : broadcastCocScale(focus, focus * h);
  }
}
