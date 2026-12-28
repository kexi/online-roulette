// カメラの奥で指が重なると深度からは手首と机の距離が分からない。
// 上腕は天板より奥にあるため、肘から中指の末節までを太さの異なる
// カプセルで近似する。照明の投影影を残し、近くで遮られる拡散光を補う。
export const armJoints = ["Elbow", "Wrist", "Middle1", "Middle3"] as const;

export const deskShadows = /* glsl */ `
  uniform vec3 uHands[16];
  float deskSegment(vec3 p, vec3 a, vec3 b, vec2 radii) {
    vec3 axis=b-a;
    float t=clamp(dot(p-a,axis)/max(1.e-7,dot(axis,axis)),0.,1.);
    vec3 d=mix(a,b,t)-p;
    float r=mix(radii.x,radii.y,t);
    float h=max(d.y,.84*r);
    float inRange=smoothstep(-.018,.005,d.y)*(1.-smoothstep(.16,.34,h));
    // 半球上で見込む立体角は、物体が離れると距離の二乗に反比例する。
    float distance2=dot(d.xz,d.xz)+h*h;
    float shade=min(1.,r*r/distance2)*h*inversesqrt(distance2);
    // 手前の床と比べて後方のパネルが明るい分を、柔らかく正面側へ落とす。
    vec2 under=d.xz+vec2(0.,.55)*h;
    float back=min(1.,r*r/(h*h+.65*dot(under,under)));
    return inRange*(.78*shade+.22*back);
  }

  float sleeveShadow(vec3 p) {
    float visibility=1.;
    for(int i=0;i<16;i+=4){
      float arm=deskSegment(p,uHands[i],uHands[i+1],vec2(.055,.041));
      float palm=deskSegment(p,uHands[i+1],uHands[i+2],vec2(.036,.046));
      float tips=deskSegment(p,uHands[i+2],uHands[i+3],vec2(.046,.029));
      // 連続する関節の重なりで同じ面積を二度引かない。
      float occlusion=max(arm,max(palm,tips));
      visibility*=1.-.81*occlusion;
    }
    return max(.08,visibility);
  }

  float deskEdge(vec2 p,vec2 a,vec2 b,float spread) {
    vec2 ab=b-a;
    float u=clamp(dot(p-a,ab)/dot(ab,ab),0.,1.);
    vec2 delta=p-mix(a,b,u);
    return exp(-dot(delta,delta)/(spread*spread));
  }

  // 解像度数ピクセルのペン、積んだ紙の縁、タブレットのゴム足は、
  // 影マップだけではカットやズームに伴って接地が点滅する。
  float propShadow(vec2 p) {
    float s=sign(p.x);
    vec2 local=p-vec2(.85*s,-.12);
    vec2 q=mat2(.996195,.087156*s,-.087156*s,.996195)*local;
    vec2 gap=max(abs(q)-vec2(.105,.1485),0.);
    float paper=dot(gap,gap);
    float shade=.47*exp(-paper/.000019)+.17*exp(-paper/.00032);
    vec2 a=vec2(-.145,-.09), b=vec2(-.130,.06);
    shade+=.48*deskEdge(local,a,b,.0053)+.25*deskEdge(local,a,b,.012);
    vec2 z=p-vec2(1.50,-.408);
    vec2 dist=mat2(-.444724,-.895668,.895668,-.444724)*z;
    vec2 pad=max(abs(dist)-vec2(.104,.048),0.);
    shade+=.48*exp(-dot(pad,pad)/.006);
    shade+=.37*deskEdge(p,vec2(1.473,-.559),vec2(1.363,-.339),.011);
    shade+=.46*deskEdge(p,vec2(1.644,-.433),vec2(1.567,-.279),.009);
    return 1.-min(.88,shade);
  }
`;
