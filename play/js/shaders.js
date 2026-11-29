/** GLSL for the orrery. Scene passes write linear HDR; `COMPOSITE_FRAG` tonemaps. */

const NOISE = `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x);
  float b = mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x);
  float c = mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x);
  float d = mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
float fbm(vec3 p) {
  float amp = 0.5;
  float sum = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += amp * vnoise(p);
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    amp *= 0.5;
  }
  return sum;
}
float fbm3(vec3 p) {
  float amp = 0.5;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    sum += amp * vnoise(p);
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    amp *= 0.5;
  }
  return sum;
}`;

// Stellar activity rotates in body space. Sample the same field on the surface
// and on the limb plane so a prominence stays above its photospheric footpoint.
const STELLAR_FIELD = `
vec3 stellarCoord(vec3 n, float time, float seed) {
  float a = time*0.018 + seed*6.28;
  return vec3(cos(a)*n.x + sin(a)*n.z, n.y, -sin(a)*n.x + cos(a)*n.z);
}
float activity(vec3 p) {
  return max(smoothstep(0.80,0.97,dot(p,normalize(vec3(0.82,0.31,0.43)))),
         max(smoothstep(0.79,0.96,dot(p,normalize(vec3(-0.65,-0.18,0.70)))),
             smoothstep(0.78,0.98,dot(p,normalize(vec3(-0.12,0.27,-0.92))))));
}`;

export const MESH_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
uniform mat4 uView;
uniform mat4 uProj;
uniform mat4 uModel;
out vec3 vN;
out vec3 vW;
out vec3 vL;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  vL = aPos;
  gl_Position = uProj * uView * w;
}`;

/**
 * uKind: 0 planet, 1 star, 2 hole, 3 shard, 4 pulsar, 5 comet, 6 ring, 7 moon, 9 hearth, 10 orbit wire.
 * uPulse is a per-kind dial: pulsar brightness, ring charge, shard glint.
 */
export const MESH_FRAG = `#version 300 es
precision highp float;
in vec3 vN;
in vec3 vW;
in vec3 vL;
uniform vec3 uColor;
uniform vec3 uEye;
uniform float uKind;
uniform float uTime;
uniform float uSeed;
uniform float uPulse;
uniform vec3 uLightPos[4];
uniform vec3 uLightCol[4];
uniform int uLightN;
uniform vec3 uAmbient;
uniform bool uGas;
uniform vec3 uSunDir;
uniform vec3 uMagneticAxis;
uniform float uWake;
uniform vec3 uRingAxis;
uniform samplerCube uAerialSky;
uniform samplerCube uPreviousAerial;
uniform float uSkyMix;
uniform float uSkyTurn;
out vec4 o;
${NOISE}
${STELLAR_FIELD}
vec3 rotY(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}
vec3 lightAt(vec3 n, vec3 w, float wrap) {
  vec3 sum = uAmbient;
  for (int i = 0; i < 4; i++) {
    if (i >= uLightN) break;
    vec3 l = uLightPos[i] - w;
    float d = max(length(l), 0.001);
    float nl = clamp((dot(n, l / d) + wrap) / (1.0 + wrap), 0.0, 1.0);
    sum += uLightCol[i] * nl / (1.0 + d * d * 0.0007);
  }
  return sum;
}
// A spherical cut through a scattered impact field. The lip has a lit
// and a shaded side, unlike a circular stain in the albedo.
float impact(vec3 q, float frequency) {
  vec3 cell = q * frequency + uSeed*38.3;
  vec3 id = floor(cell);
  vec3 p = fract(cell) - 0.5;
  p -= (vec3(hash13(id),hash13(id+13.0),hash13(id-11.0))-0.5)*0.27;
  float r = length(p)/(0.20 + 0.14*hash13(id+5.0));
  float rim = exp(-64.0*(r-0.91)*(r-0.91));
  return rim*(0.2+0.7*dot(p,vec3(-1,1,1))) - 0.42*(1.0-smoothstep(0.30,0.91,r));
}
vec3 world(vec3 n, vec3 v, float mu) {
  vec3 sun = uSunDir;
  float noon = dot(n,sun);
  vec3 key = lightAt(n,vW,0.06) + vec3(0.92,0.82,0.72) * max(noon,0.0)*(uLightN==0 ? 0.96 : 0.20);
  vec3 q = rotY(normalize(vL),uTime*0.026 + uSeed*6.28);
  vec3 salt = vec3(uSeed*19.0,2.3,7.1);
  vec3 chalk = mix(vec3(0.73,0.67,0.57),sqrt(uColor),0.47);
  vec3 alb;
  float sheen = 0.0;
  if (uGas) {
    // Differential rotation winds the latitude jets around an oval vortex.
    vec3 pole = normalize(vec3(0.33, uSeed-0.54, 0.94));
    vec3 offset = q-pole;
    float spin = 3.8*exp(-dot(offset,offset)*13.0);
    q = q*cos(spin) + cross(pole,q)*sin(spin) + pole*dot(pole,q)*(1.0-cos(spin));
    q = rotY(q, 0.055*sin(q.y*23.0 + uTime*0.21));
    float billow = fbm3(q*6.0+salt);
    float jet = q.y + 0.052*(billow-0.48);
    float cloud = fbm3(vec3(q.x*2.8,jet*26.0,q.z*2.8)+salt);
    float stripes = 0.50+0.30*sin(jet*25.0+2.4*sin(jet*6.0)+billow*2.6)+0.20*sin(jet*71.0+cloud*4.8);
    alb = mix(uColor*0.45,chalk,smoothstep(0.22,0.87,stripes*0.50+cloud*0.81));
    // High cloud decks shade adjacent bands most strongly at grazing incidence.
    vec3 slant = rotY(sun,uTime*0.026 + uSeed*6.28);
    float upwind = fbm3(vec3(q.x*2.8,jet*26.0,q.z*2.8)+salt+slant*0.48);
    float shadow = smoothstep(0.02,0.20,upwind-cloud)*(1.0-smoothstep(0.03,0.52,abs(noon)));
    alb *= (0.69+0.63*billow)*(1.0-0.31*shadow);
  } else {
    float terrain = fbm(q*3.8+salt);
    float detail = fbm3(q*17.0+salt);
    float crater = impact(q,4.7)+0.62*impact(q,12.3);
    if (uKind == 7.0) {
      float crack = exp(-abs(terrain+0.13*(detail-0.5)-0.48)*95.0);
      alb = mix(uColor*0.72,chalk*1.22,detail)*(1.0 + crater - 0.40*crack);
    } else {
      float land = smoothstep(0.445,0.505,terrain);
      float shelf = exp(-abs(terrain-0.472)*41.0);
      vec3 ground = mix(uColor*0.58,chalk*0.84,smoothstep(0.38,0.72,detail));
      alb = mix(uColor*vec3(0.19,0.33,0.37),ground*(1.0+crater),land) + shelf*chalk*0.16;
      vec3 wind = rotY(q,uTime*0.034);
      float vapor = fbm(wind*6.4+salt+0.58*fbm3(wind*2.4-salt));
      float cloud = smoothstep(0.54,0.68,vapor);
      alb = mix(alb*(1.0-0.18*smoothstep(0.50,0.58,vapor)),chalk*1.08,cloud);
      sheen = pow(max(dot(reflect(-sun,n),v),0.0),38.0)*(1.0-land)*(1.0-cloud);
    }
  }
  if (dot(uRingAxis,uRingAxis)>0.5 && abs(dot(sun,uRingAxis))>0.001) {
    float t = -dot(n,uRingAxis)/dot(sun,uRingAxis);
    float r = length(n+t*sun);
    if (t>0.0) key *= 1.0-0.48*smoothstep(1.32,1.40,r)*(1.0-smoothstep(2.09,2.18,r));
  }
  vec3 col = alb*(key+vec3(0.026,0.028,0.03)) + sheen*chalk*0.52;
  float rim = pow(1.0-mu,3.8);
  if (uKind==7.0) return col+chalk*rim*0.055;
  vec3 air = mix(sqrt(uColor),vec3(0.30,0.49,0.53),0.32);
  col += air*rim*(0.09 + 1.02*smoothstep(-0.25,0.72,noon));
  return col + vec3(0.52,0.18,0.055)*exp(-abs(noon+0.065)*13.0)*(0.14+0.86*rim);
}
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(uEye - vW);
  float mu = clamp(dot(n, v), 0.0, 1.0);
  float fres = pow(1.0 - mu, 3.0);
  vec3 col;
  if (uKind < 0.5 || uKind == 7.0) {
    col = world(n,v,mu);
  } else if (uKind == 1.0 || uKind == 9.0) {
    vec3 p = stellarCoord(normalize(vL),uTime,uSeed);
    vec3 drift = vec3(0.0, uTime * 0.065, 0.0);
    float flow = fbm3(p * 3.8 + drift);
    float field = fbm3(p * 8.5 + flow * 2.8 - drift);
    vec3 cells = p * 31.0 + vec3(flow,field,flow-field) * 4.5;
    float grain = vnoise(cells + drift);
    float lane = 1.0 - smoothstep(0.015, 0.14, abs(grain - 0.47));
    float detail = 1.0 - smoothstep(0.4, 1.4, length(fwidth(cells)));
    float plage = smoothstep(0.30,0.68,field);
    float spot = smoothstep(0.22,0.36,field + 0.12 * (grain-0.5));
    float temperature = clamp(0.22 + 0.60 * plage + 0.24 * grain - 0.22 * lane * detail,0.0,1.0);
    vec3 plasma = mix(uColor * vec3(1.0,0.58,0.35), vec3(1.0,0.54,0.19), temperature);
    col = plasma * (0.42 + 1.68 * temperature) * mix(0.32,1.0,spot)
        * (0.28 + 0.72 * pow(mu,0.63)) * (1.0-0.62*activity(p));
    if (uKind == 9.0) {
      float iron = fbm3(p*14.0+uSeed*15.0);
      float seam = abs(field-0.47 + 0.14*(iron-0.5));
      float fissure = 1.0-smoothstep(0.008,0.024+min(fwidth(seam),0.018),seam);
      vec3 coal = vec3(0.034,0.026,0.023)*(0.34+1.5*iron)*(0.50+0.50*mu)
                + vec3(0.11,0.095,0.080)*fres + vec3(0.26,0.042,0.008)*fissure;
      float ignition = (1.0-exp(-6.0*seam))*(0.92+0.08*iron);
      float front = smoothstep(0.0,0.14,uWake-ignition);
      col = mix(coal,col,front) + vec3(0.65,0.16,0.025)*4.0*front*(1.0-front);
    }
  } else if (uKind < 2.5) {
    col = vec3(0.0);
  } else if (uKind < 3.5) {
    vec3 l = lightAt(n, vW, 0.4);
    float glint = 0.0;
    if (uLightN > 0) {
      vec3 r = reflect(-v, n);
      glint = pow(max(dot(r, normalize(uLightPos[0] - vW)), 0.0), 26.0);
    }
    col = uColor * (0.1 + 0.55 * l);
    col += uColor * pow(1.0 - mu, 2.0) * 1.3;
    col += vec3(1.0, 0.97, 0.9) * glint * 3.2;
    col += uColor * 0.3 * uPulse;
  } else if (uKind < 4.5) {
    float band = 0.5 + 0.5 * sin(vL.y * 14.0 + 1.7*vL.x - uTime * 2.0);
    float e = mix(0.22, 1.0, uPulse);
    col = uColor * e * (0.38 + 1.45 * band * band * uPulse) * (0.42 + 0.58*mu);
    float pole = pow(abs(dot(n,uMagneticAxis)), 8.0);
    col += vec3(0.76,0.89,1.0) * pole * uPulse * 2.8;
    col += uColor * fres * e * 0.55;
  } else if (uKind < 5.5) {
    col = mix(uColor * 1.8, vec3(5.0, 4.4, 3.6), pow(mu, 1.6));
  } else if (uKind < 6.5) {
    float a = atan(vL.y, vL.x);
    float run = 0.72 + 0.28 * sin(a * 18.0 - uTime * 3.2);
    col = uColor * uPulse * run + uColor * fres * 0.6 * uPulse;
  } else {
    // Calibrated brass orbit wire, with a subdued highlight on its outside edge.
    float cycle = atan(vL.y,vL.x)*24.0;
    float notch = smoothstep(0.87,0.96,cos(cycle))*(1.0-smoothstep(0.3,1.4,fwidth(cycle)));
    col = uColor*(0.37+0.36*fres+0.41*notch)*uPulse;
  }
  if (uKind==0.0 || uKind==7.0 || uKind==3.0) {
    float column = 1.0-exp(-max(length(uEye-vW)-32.0,0.0)*0.0035);
    vec3 ray = rotY(-v,-uSkyTurn);
    vec3 airlight = textureLod(uAerialSky,ray,5.0).rgb;
    if (uSkyMix < 1.0) airlight = mix(textureLod(uPreviousAerial,ray,5.0).rgb,airlight,uSkyMix);
    col = mix(col,0.028+airlight*airlight,column*0.53);
  }
  // Alpha is the visible stellar source for radial shafts. Solids overwrite it.
  float source = (uKind == 1.0 ? 1.0 : uKind == 9.0 ? uWake : 0.0) * (0.58 + 0.42*clamp(col.r,0.0,1.0));
  o = vec4(col,source);
}`;

/** A quad spanned by two world axes. Camera-facing or lying in a plane. */
export const GLOW_VERT = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCenter;
uniform vec3 uAxisX;
uniform vec3 uAxisY;
out vec2 vUv;
void main() {
  vUv = aPos;
  vec3 w = uCenter + uAxisX * aPos.x + uAxisY * aPos.y;
  gl_Position = uProj * uView * vec4(w, 1.0);
}`;

/** 0 corona, 1 glow, 2 reticle, 3 air, 4 gate film, 5 disk, 6 lensed arc,
 * 7 planetary rings, 8 door, 9 comet coma, 10 photon ring. */
export const GLOW_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uColor;
uniform float uKind;
uniform float uTime;
uniform float uSeed;
uniform vec2 uDirection;
uniform float uIncidence;
uniform float uOpacity;
uniform vec3 uAxisX;
uniform vec3 uAxisY;
uniform float uInner;
uniform float uGain;
out vec4 o;
${NOISE}
${STELLAR_FIELD}
float cutLine(float dist, float width, float aa) {
  return (1.0-smoothstep(max(0.0,width-aa),width+aa,abs(dist))) * min(1.0,width/aa+0.32);
}
void main() {
  float r = length(vUv);
  float aa = max(fwidth(r)*0.65,0.0005);
  if (r > 1.0) discard;
  float a = atan(vUv.y, vUv.x);
  vec3 col = vec3(0.0);
  if (uKind < 0.5) {
    float x = max(r - uInner, 0.0) / (1.0 - uInner);
    vec2 angle = vUv / max(r,0.001);
    vec3 radial = normalize(uAxisX)*angle.x + normalize(uAxisY)*angle.y;
    vec3 coord = stellarCoord(radial,uTime,uSeed);
    float footpoint = activity(coord);
    float field = mix(vnoise(coord * 3.3),1.0,footpoint*0.75);
    float thread = vnoise(coord*26.0 + sin(x * 7.0 + field * 6.0));
    float plume = exp(-x * mix(13.0,5.5,field)) * (0.23 + field + 0.4*thread);
    // Magnetic arches rise from two footpoints on the limb and drift slowly.
    float phase = atan(coord.z,coord.x+0.00001) * 7.0 + field * 4.6 + uSeed * 9.0 + uTime * 0.055;
    float arch = max(0.0, sin(phase)) * (0.012 + 0.095 * field * field);
    float width = max(fwidth(x) * 1.1, 0.004);
    float loop = exp(-abs(x - arch) / width) * smoothstep(0.0,0.02,arch) * smoothstep(0.32,0.72,field);
    col = uColor * plume + mix(uColor,vec3(1.0,0.68,0.30),0.4) * loop * (0.4+0.45*thread);
    col *= 1.0 - smoothstep(0.6,1.0,r);
  } else if (uKind < 1.5) {
    col = uColor * exp(-r * r * 6.0) * (1.0-smoothstep(0.5,1.0,r));
  } else if (uKind < 2.5) {
    float line = cutLine(r-0.935, uInner > 0.5 ? 0.009 : 0.006, aa);
    float sector = cos(4.0*(a-uSeed));
    float gap = uInner > 0.5 ? 0.38 : -0.72;
    float angularAA = max(fwidth(sector),0.001);
    col = uColor * line * smoothstep(gap-angularAA,gap+angularAA,sector);
  } else if (uKind < 3.5) {
    float x = max(r - uInner, 0.0) / (1.0 - uInner);
    float sunlight = 0.14 + 0.86 * smoothstep(-0.35,0.75,dot(vUv/max(r,0.001),uDirection));
    col = uColor * sunlight * exp(-x * 7.0) * smoothstep(uInner-0.018,uInner,r);
  } else if (uKind < 4.5) {
    float ripple = 0.5 + 0.5 * sin(r * 24.0 - uTime * 2.4);
    col = uColor * (1.0-smoothstep(0.985,1.0,r)) * (0.009 + (0.05 + 0.29*ripple)*pow(r,8.0));
  } else if (uKind < 5.5) {
    float band = smoothstep(uInner, uInner+0.035,r) * (1.0-smoothstep(0.6,1.0,r));
    float spiral = a - 3.6 * log(max(r,0.01)) + uTime * 0.24;
    float eddy = fbm3(vec3(cos(spiral)*2.2,sin(spiral)*2.2,r*9.0+uSeed));
    float lane = 0.5 + 0.5*cos(r*142.0 + eddy*9.0 + sin(spiral*3.0));
    lane = mix(lane, 0.5, smoothstep(0.025,0.09,fwidth(r)));
    float hot = exp(-max(r-uInner,0.0)*5.6);
    float approach = dot(vec2(-vUv.y,vUv.x)/max(r,0.01), uDirection);
    float doppler = 1.0/(1.0-0.32*approach);
    vec3 c = mix(uColor,vec3(1.0,0.78,0.46), hot*clamp(0.5+0.5*approach,0.0,1.0));
    col = c * band * (0.35+1.7*hot) * (0.35+eddy+0.55*lane) * pow(doppler,3.0);
  } else if (uKind < 6.5) {
    // Secondary image of the far side of the disk wrapping over the shadow.
    float arc = 0.52 + 0.18*abs(vUv.y);
    float dist = (r-arc) / (0.035 + 0.053*max(vUv.y,0.0));
    float lanes = 0.68+0.32*cos(dist*8.0 + 2.0*sin(3.0*a+uTime*0.18));
    float approach = (vUv.x/max(r,0.01))*uIncidence;
    float doppler = 1.0/(1.0-0.32*approach);
    col = mix(uColor,vec3(1.0,0.73,0.41),0.44+0.18*approach) * exp(-dist*dist) * lanes
        * (0.2+0.8*smoothstep(-0.4,0.55,vUv.y))*pow(doppler,3.0);
  } else if (uKind < 7.5) {
    // Units of outer radius. Closest approach of the sun ray to the planet
    // gives a cylindrical umbra with a soft penumbra on the far ansa.
    float along = dot(vUv,uDirection);
    float miss = sqrt(max(r*r-along*along,0.0));
    float lit = along < 0.0 ? smoothstep(0.438,0.478,miss) : 1.0;
    float edge = smoothstep(uInner,uInner+0.015,r)*(1.0-smoothstep(0.982,1.0,r));
    float gap = smoothstep(0.010,0.019,abs(r-0.843));
    float grain = 0.5+0.5*cos(r*298.0+2.1*sin(r*51.0+uSeed));
    grain = mix(grain,0.5,smoothstep(0.004,0.019,fwidth(r)));
    float density = edge*gap*(0.32+0.45*grain+0.17*cos(r*67.0));
    vec3 ice = mix(uColor,vec3(0.76,0.67,0.55),0.65+0.18*grain);
    o = vec4(ice*(0.11+lit*(0.30+0.55*uIncidence)),density);
    return;
  } else if (uKind < 8.5) {
    float shimmer = sin(3.0*a + r*13.0 + uSeed*5.0 - uTime*0.18);
    float mirror = pow(r,3.0)*(0.48+0.42*shimmer);
    vec3 pool = mix(vec3(0.006,0.009,0.013), vec3(0.049,0.066,0.071), mirror);
    float lathe = cutLine(r-0.972,0.005,aa) + 0.72*cutLine(r-0.926,0.004,aa);
    float bevel = cutLine(r-0.884,0.013,aa);
    float index = 0.0;
    if (dot(uDirection,uDirection)>0.5) {
      float axial = dot(vUv,uDirection);
      float lateral = dot(vUv,vec2(-uDirection.y,uDirection.x));
      index = cutLine(lateral,0.006+0.075*max(0.0,axial-0.66),aa)
            * smoothstep(0.63,0.68,axial)*(1.0-smoothstep(0.86,0.88,axial));
    }
    vec3 brass = vec3(0.78,0.45,0.18)*(0.71+0.29*cos(a-0.7));
    col = pool + brass*lathe + uColor*(bevel*(0.72+0.21*shimmer)+index)*uGain;
    float coverage = (1.0-smoothstep(1.0-aa,1.0,r))*uOpacity;
    o = vec4(col, coverage * clamp(0.76-0.22*r+0.36*(lathe+bevel+index),0.0,1.0));
    return;
  } else if (uKind < 9.5) {
    // Radiation pressure flattens the windward face. Projection vanishes end-on.
    float along = dot(vUv,uDirection);
    vec2 q = vUv - uDirection * along * (along > 0.0 ? 0.33 : -0.65);
    float rr = dot(q,q);
    col = uColor*exp(-rr*8.0)*(1.0-smoothstep(0.68,1.0,r));
  } else {
    float width = max(0.006, aa);
    col = uColor*cutLine(r-uInner,width,aa);
  }
  o = vec4(col * uGain, 1.0);
}`;

/** Ribbons: the trail, the spear, the tether, pulsar beams. */
export const RIBBON_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in float aA;
layout(location=2) in float aSide;
layout(location=3) in float aU;
uniform mat4 uView;
uniform mat4 uProj;
out float vA;
out float vS;
out float vU;
void main() {
  vA = aA;
  vS = aSide;
  vU = aU;
  gl_Position = uProj * uView * vec4(aPos, 1.0);
}`;

export const RIBBON_FRAG = `#version 300 es
precision highp float;
in float vA;
in float vS;
in float vU;
uniform vec3 uColor;
uniform vec3 uHot;
uniform float uGain;
uniform float uDash;
uniform int uProfile;
uniform float uTime;
out vec4 o;
void main() {
  float soft = max(1.0 - vS * vS, 0.0);
  float dash = 1.0;
  if (uDash > 0.0) {
    float f = fract(vU * uDash - uTime * 1.6);
    dash = 0.35 + 0.65 * smoothstep(0.0, 0.12, f) * (1.0-smoothstep(0.5,0.7,f));
  }
  vec3 col = (uColor * soft * soft + uHot * pow(soft, 7.0)) * uGain * clamp(vA, 0.0, 1.0) * dash;
  if (uProfile == 4 || uProfile == 5) {
    float aa = clamp(fwidth(vS)*0.62,0.015,0.5);
    float spine = 1.0-smoothstep(0.20-aa,0.34+aa,abs(vS));
    float skirt = 1.0-smoothstep(0.76-aa,0.94+aa,abs(vS));
    float crest = pow(0.5+0.5*cos(vU*0.53-uTime*4.2),10.0);
    float pulse = uProfile == 5 ? 0.86+0.68*crest : 0.66+0.14*cos(vU*0.64-uTime);
    vec3 enamel = mix(vec3(0.011,0.036,0.032),uColor*uGain,pow(soft,3.0));
    o = vec4(enamel + uHot*spine*pulse*uGain, skirt*vA);
    return;
  } else if (uProfile == 3) {
    float thread = 0.5+0.5*cos(vS*16.0 + sin(vU*0.19)*2.1);
    float gas = exp(-vS*vS*4.2);
    col = (uColor * soft*soft * (0.47+0.55*thread) + uHot * gas*gas)
        * uGain * clamp(vA,0.0,1.0);
  } else if (uProfile > 0) {
    float phase = vU * 0.85 - uTime * 2.1;
    float filament = sin(phase * 0.45 + vS * 7.0) * 0.10;
    float spine = exp(-abs(vS + filament) * 11.0);
    float folds = 0.50 + 0.50 * cos(vS * 15.0 + sin(phase*0.75 + 2.0*vS)*1.5);
    float sheath = exp(-vS*vS*3.8) * soft * folds;
    float knots = 0.8+0.2*sin(phase);
    if (uProfile == 1) {
      sheath *= 0.30+0.40*pow(0.5+0.5*cos(phase*0.72+vS*3.0),2.0);
      knots = 0.72+0.28*cos(phase*1.6);
    }
    col = (uColor*sheath + uHot*spine*knots) * uGain * vA;
  }
  o = vec4(col, 1.0);
}`;

export const POINT_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in float aSize;
layout(location=2) in vec3 aColor;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uTwinkle;
uniform vec4 uLens[2];
uniform float uScale;
out vec3 vColor;
void main() {
  vec3 p = aPos;
  for (int i = 0; i < 2; i++) {
    float rs = uLens[i].w;
    if (rs <= 0.0) continue;
    vec3 d = normalize(p), axis = uLens[i].xyz;
    vec3 tangent = d - axis*dot(d,axis);
    float r = max(length(tangent),0.0001);
    if (dot(d,axis) > 0.0) {
      float apparent = 0.5 * (r + sqrt(r*r + 6.6*rs*rs));
      p = length(p)*normalize(d + tangent/r*(apparent-r)*(1.0-smoothstep(4.0*rs,8.0*rs,apparent)));
    }
  }
  gl_Position = uProj * uView * vec4(p, 1.0);
  gl_PointSize = max(aSize * uScale, 1.0);
  float tw = 1.0 + uTwinkle * 0.14 * sin(uTime * (0.8 + aSize * 0.9) + aPos.x * 0.37 + aPos.y * 0.21);
  float coverage = min(1.0,aSize*uScale);
  vColor = aColor * tw * coverage*coverage;
}`;

export const POINT_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
uniform float uGain;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = dot(d, d);
  if (r > 0.25) discard;
  float a = (1.0-smoothstep(0.0,0.25,r));
  o = vec4(vColor * a * a * uGain, 1.0);
}`;

/** Dust that wraps around the comet in a box, so speed has something to pass. */
export const DUST_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in float aEnd;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uOrigin;
uniform vec3 uStreak;
uniform float uBox;
out float vA;
void main() {
  bool mid = (gl_VertexID / 2) % 3 == 0;
  float box = uBox*(mid ? 2.15 : 0.78);
  vec3 p = mod(aPos*(box/uBox) - uOrigin + box*0.5, box) - box*0.5;
  float edge = length(p) / (box * 0.5);
  vA = (1.0-smoothstep(0.55,1.0,edge))*(1.0-aEnd)*(mid ? 0.42 : 1.0);
  gl_Position = uProj * uView * vec4(p + uOrigin - uStreak * aEnd * (mid ? 0.36 : 1.0), 1.0);
}`;

export const DUST_FRAG = `#version 300 es
precision highp float;
in float vA;
uniform vec3 uColor;
uniform float uGain;
out vec4 o;
void main() {
  o = vec4(uColor * vA * uGain, 1.0);
}`;

export const SCREEN_VERT = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vUv;
out vec2 vNdc;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/** Paints one cube face of the nebula. Stored with gamma 2 to spend the 8 bits in the dark. */
export const BAKE_FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uFaceX;
uniform vec3 uFaceY;
uniform vec3 uFaceZ;
uniform vec3 uVoid;
uniform vec3 uNebA;
uniform vec3 uNebB;
uniform vec3 uBand;
uniform float uSeed;
out vec4 o;
${NOISE}
// Place a kernel inside each selected cell. Integrate its footprint at bake
// resolution so the distant cluster members survive the 512-face tier.
vec3 starLayer(vec2 uv, float grid, float fill, float power, vec3 salt) {
  vec2 cell = uv * grid;
  vec3 id = vec3(floor(cell), dot(uFaceZ,vec3(1,3,5))) + salt;
  float aa = grid * fwidth(uv.x);
  float rank = hash13(id);
  if (rank > fill) return vec3(0);
  vec2 offset = vec2(hash13(id + 15.3), hash13(id + 38.7));
  vec2 delta = fract(cell) - mix(vec2(0.19),vec2(0.81),offset);
  float size = mix(0.038,0.155,pow(hash13(id + 71.4),5.0));
  float variance = size*size + aa*aa*0.12;
  float ds = dot(delta,delta);
  float pin = exp(-ds/variance)*size*size/variance;
  vec3 tint = mix(vec3(1.0,0.62,0.33),vec3(0.61,0.82,1.0),hash13(id + 5.9));
  return tint * power * (pin + 0.022*exp(-ds/(5.0*variance)));
}
vec3 galaxy(vec3 d, vec3 salt) {
  float z = hash13(salt)*1.8-0.9;
  float angle = hash13(salt + 3.7)*6.283185;
  vec3 axis = vec3(sqrt(1.0-z*z)*cos(angle),z,sqrt(1.0-z*z)*sin(angle));
  if (dot(axis,d)<0.997) return vec3(0);
  vec3 x = normalize(cross(vec3(0,1,0),axis));
  vec2 q = vec2(dot(x,d),dot(cross(axis,x),d));
  float tilt = hash13(salt+12.0)*3.14;
  q = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*q;
  q /= vec2(0.014,0.004);
  float r = length(q);
  float arm = 0.5+0.5*cos(2.0*atan(q.y,q.x+0.00001)-4.0*log(1.0+r));
  return vec3(0.7,0.63,0.53)*exp(-r*1.8)*(0.08+0.14*arm)
       + vec3(0.90,0.74,0.54)*exp(-r*r*12.0)*0.34;
}
void main() {
  vec3 d = normalize(uFaceZ + uFaceX * vNdc.x + uFaceY * vNdc.y);
  vec3 s = vec3(uSeed * 1.71, uSeed * 3.53, uSeed * 2.23);
  vec3 p = d*3.15 + s;
  vec3 warp = vec3(fbm3(p),fbm3(p+19.1),fbm3(p-31.8))-0.48;
  vec3 curl = p + warp*1.62;
  float gas = fbm(curl*1.62);
  float billow = fbm(curl*4.3 + gas*1.05);
  float filaments = fbm(curl*13.5 + billow*2.2);
  float latitude = dot(d,uBand) + warp.y*0.44;
  float band = exp(-latitude*latitude*8.4);
  float sheet = latitude + (gas-0.49)*0.54;
  float ridge = exp(-sheet*sheet*18.0);
  float knots = smoothstep(0.30,0.70,billow+0.23*(filaments-0.5));
  vec3 pearl = mix(vec3(0.72,0.68,0.58),sqrt(uNebA),0.48);
  vec3 col = uVoid*0.76 + pearl*band*(0.006+0.036*gas*gas);
  // Offset the density sample towards an illuminating association. Only
  // exposed cloud faces catch its light; interiors open into dark cavities.
  vec3 toward = normalize(vec3(0.65,0.27,-0.59)-uBand*0.32);
  float front = 0.70*gas + 0.30*billow;
  float shadow = fbm((curl+toward*0.21)*1.62);
  float exposed = smoothstep(-0.06,0.19,front-shadow);
  float cloud = smoothstep(0.38,0.66,front);
  float fine = smoothstep(0.28,0.68,filaments);
  vec3 ion = mix(mix(uNebB,uNebA,0.33),mix(uNebA,pearl,0.4*fine),exposed);
  col += ion*cloud*ridge*(0.052+0.32*exposed)*(0.43+0.57*fine);
  col += uNebB*(0.018+0.18*band)*smoothstep(0.39,0.68,billow)*(1.0-0.78*cloud);
  float lane = sheet + 0.056 + (billow-0.5)*0.21 + (filaments-0.5)*0.075;
  float extinction = 2.4*exp(-lane*lane*185.0)*(0.24+0.90*knots)
                   + band*smoothstep(0.49,0.65,front)*(1.0-exposed)*2.1;
  vec2 uv = vNdc*0.5+0.5;
  float cluster = band*smoothstep(0.50,0.69,billow);
  col += starLayer(uv,276.0,0.014+0.13*band+0.61*cluster,0.74,s);
  col *= exp(-extinction);
  col += starLayer(uv,124.0,0.016+0.055*cluster,1.55,s+51.3);
  col += starLayer(uv,79.0,0.014,0.88,s+92.7);
  for (int i=0; i<7; i++) col += galaxy(d,s+float(i)*11.34);
  o = vec4(sqrt(max(col,0.0)),1.0);
}`;

export const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uFwd;
uniform vec3 uRt;
uniform vec3 uUp;
uniform samplerCube uSkyA;
uniform samplerCube uSkyB;
uniform float uMix;
uniform vec4 uLens[2];
out vec4 o;
void main() {
  vec3 d = normalize(uFwd + uRt * vNdc.x + uUp * vNdc.y);
  for (int i = 0; i < 2; i++) {
    vec3 axis = uLens[i].xyz;
    float rs = uLens[i].w;
    if (rs <= 0.0 || dot(d,axis) <= 0.0) continue;
    vec3 transverse = d - axis*dot(d,axis);
    float r = max(length(transverse),0.0001);
    float bend = 1.65 * rs*rs / max(r,rs) * (1.0-smoothstep(4.0*rs,8.0*rs,r));
    d = normalize(d - transverse*(bend/r));
  }
  vec3 c = mix(texture(uSkyA, d).rgb, texture(uSkyB, d).rgb, uMix);
  o = vec4(c * c, 0.0);
}`;

export const BRIGHT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uThreshold;
out vec4 o;
vec3 pre(vec3 c) {
  c = min(c, vec3(24.0));
  float br = max(c.r, max(c.g, c.b));
  float knee = uThreshold * 0.5;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  return c * max(soft, br - uThreshold) / max(br, 1e-4);
}
void main() {
  vec3 c = texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  o = vec4(pre(c * 0.25), 1.0);
}`;

export const DOWN_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.0
    + texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  o = vec4(c * 0.125, 1.0);
}`;

export const UP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uGain;
out vec4 o;
void main() {
  vec3 c = texture(uTex, vUv).rgb * 4.0;
  c += (texture(uTex, vUv + uTexel * vec2(-1.0, 0.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, 0.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(0.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
  c += texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb
    + texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  float warmth = smoothstep(0.0,0.6,(c.r-c.b)/max(c.r,0.01));
  o = vec4(c * (uGain / 16.0) * mix(vec3(1),vec3(1.012,0.994,0.963),warmth), 1.0);
}`;

/** Quarter-size optical scatter, before the bloom mips are accumulated. */
export const OPTICS_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uBright;
uniform vec3 uStars[4];
uniform vec3 uColors[4];
uniform int uCount;
uniform float uAspect;
out vec4 o;
void main() {
  vec3 scatter = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (i >= uCount) break;
    vec2 toSun = uStars[i].xy-vUv;
    float radius = uStars[i].z;
    float distance = length(toSun*vec2(uAspect,1.0))/radius;
    // Integrate inverse-square irradiance through a finite, optically thin
    // column around the star. In units of stellar radii this is atan(L/b)/b.
    // The resolved stellar mask turns the medium down during an eclipse.
    if (distance < 18.0) {
      vec2 sampleOffset = vec2(0.45*radius/uAspect,0.0);
      float visible = 0.5*(texture(uSource,uStars[i].xy+sampleOffset).a
                         +texture(uSource,uStars[i].xy-sampleOffset).a);
      float impact = max(distance,0.9);
      float column = atan(8.0/impact)/impact;
      scatter += sqrt(uColors[i])*visible*column*0.085*(1.0-smoothstep(10.0,18.0,distance));
    }
    if (distance < 0.85 || distance > 5.5) continue;
    // Integrate from this pixel towards the near limb. The resolved source
    // mask already contains any body or gate crossing the face of the star.
    float shaft = 0.0;
    for (int j = 0; j < 12; j++) {
      float along = (float(j)+0.5)/12.0;
      vec2 sampleUV = vUv + toSun * (1.0 - (1.32-0.99*along)/distance);
      if (any(lessThan(sampleUV,vec2(0))) || any(greaterThan(sampleUV,vec2(1)))) continue;
      shaft += texture(uSource,sampleUV).a * (1.0-along*0.65);
    }
    scatter += uColors[i] * shaft * (0.043*exp(-0.85*(distance-1.0)))
             * smoothstep(0.85,1.2,distance) * (1.0-smoothstep(4.0,5.5,distance));
  }
  // Sparse horizontal taps on thresholded, quarter-size radiance.
  vec3 streak = vec3(0.0);
  for (int j = -6; j <= 6; j++) {
    float t = float(j)/6.0;
    vec2 uv = vUv + vec2(t * (0.028 + 0.085*abs(t))/uAspect,0.0);
    if (uv.x < 0.0 || uv.x > 1.0) continue;
    vec3 bright = texture(uBright, uv).rgb;
    float peak = max(bright.r,max(bright.g,bright.b));
    streak += min(bright,vec3(6.0)) * smoothstep(0.68,1.8,peak) * exp(-abs(t)*2.6);
  }
  o = vec4(scatter + streak * 0.035, 1.0);
}`;

/** Optical scatter, bloom and film response in linear light, then grain in display space. */
export const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uOptics;
uniform bool uUseOptics;
uniform vec2 uTexel;
uniform float uHeat;
uniform float uTime;
uniform float uBloomGain;
uniform float uExposure;
uniform float uFlash;
uniform float uDanger;
uniform float uGrey;
uniform float uFade;
uniform float uHdr;
out vec4 o;
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec2 uv = vUv;
  vec2 c = uv - 0.5;
  vec3 col = texture(uScene,uv).rgb;
  if (uHeat > 0.01) {
    vec2 shift = c*(4.2*uHeat)*(0.35+dot(c,c)*1.8);
    vec2 split = uTexel*shift*min(1.0,1.25/max(length(shift),0.001));
    col.r = texture(uScene,uv + split).r;
    col.b = texture(uScene,uv - split).b;
  }
  col += texture(uBloom,uv).rgb * uBloomGain;
  if (uUseOptics) col += texture(uOptics,uv).rgb * uBloomGain * 4.0;
  col *= uExposure;
  vec2 e = vUv - 0.5;
  float edge = dot(e, e) * 2.2;
  col += vec3(1.0, 0.2, 0.04) * uDanger * edge * edge * 2.4;
  // Retain some highlight hue through the shoulder; per-channel ACES alone bleaches hot brass.
  float peak = max(max(col.r,col.g),max(col.b,0.0001));
  vec3 shoulder = mix(aces(col), col * (aces(vec3(peak)).r/peak), 0.30*smoothstep(0.6,3.0,peak));
  col = mix(clamp(col,0.0,1.0), shoulder, uHdr);
  col = pow(col, vec3(1.0 / 2.2));
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l) * vec3(1.06, 0.98, 0.88), uGrey);
  col *= mix(0.5, 1.0, (1.0-smoothstep(0.25,0.95,length(e))));
  col += vec3(1.0, 0.93, 0.82) * uFlash;
  col = mix(col, vec3(0.078, 0.055, 0.039), uFade);
  col += (hash(gl_FragCoord.xy + fract(uTime * 13.0) * 80.0) - 0.5) * 0.012 * smoothstep(0.018,0.21,l) * (1.0-uFade);
  o = vec4(col, 1.0);
}`;

export const MODEL_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec2 aUV;
uniform mat4 uVP;
uniform mat4 uModel;
out vec2 vUV;
out vec2 vRadial;
out vec3 vW;
out vec3 vN;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vUV = aUV;
  vRadial = aPos.yz;
  vW = w.xyz;
  vN = mat3(uModel) * aNrm;
  gl_Position = uVP * w;
}`;

export const MODEL_FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
in vec2 vRadial;
in vec3 vW;
in vec3 vN;
uniform sampler2D uBase;
uniform sampler2D uMR;
uniform sampler2D uNormal;
uniform sampler2D uEmit;
uniform samplerCube uEnvironment;
uniform vec3 uBaseFactor;
uniform vec2 uFactors;
uniform vec3 uEmissive;
uniform vec3 uTint;
uniform vec3 uEye;
uniform vec3 uLightPos[4];
uniform vec3 uLightCol[4];
uniform int uLightN;
uniform float uGlow;
uniform bool uGate;
uniform bool uGlass;
uniform float uDim;
uniform float uParcel;
uniform vec4 uHearth;
uniform float uCastingRadius;
uniform float uSkyTurn;
uniform float uSkyMip;
uniform samplerCube uPreviousSky;
uniform float uSkyMix;
uniform bool uMapNormal;
uniform float uOpacity;
uniform bool uLightTier;
out vec4 o;
vec3 skyLight(vec3 d, float lod) {
  float c = cos(uSkyTurn), s = sin(uSkyTurn);
  d.xz = mat2(c, s, -s, c) * d.xz;
  vec3 sky = textureLod(uEnvironment, d, lod).rgb;
  if (uSkyMix < 1.0) sky = mix(textureLod(uPreviousSky,d,lod).rgb,sky,uSkyMix);
  return sky * sky;
}
vec3 mappedNormal(vec3 n) {
  vec3 dx = dFdx(vW), dy = dFdy(vW);
  vec2 ux = dFdx(vUV), uy = dFdy(vUV);
  vec3 px = cross(dy,n), py = cross(n,dx);
  vec3 t = px * ux.x + py * uy.x, b = px * ux.y + py * uy.y;
  float scale = inversesqrt(max(max(dot(t,t), dot(b,b)), 1e-12));
  vec3 map = texture(uNormal, vUV).xyz * 2.0 - 1.0;
  return normalize(n * map.z + (t * map.x + b * map.y) * scale);
}
void main() {
  vec3 dye = texture(uBase, vUV).rgb * uBaseFactor;
  vec3 base = dye * uTint;
  vec2 mr = texture(uMR, vUV).bg * uFactors;
  float metal = mr.x, rough = clamp(mr.y, 0.18, 1.0);
  vec3 n = normalize(vN);
  // Double-sided castings show their inside faces. Light them from that side.
  if (!gl_FrontFacing) n = -n;
  if (uMapNormal) n = mappedNormal(n);
  vec3 v = normalize(uEye - vW);
  float nv = clamp(dot(n,v), 0.001, 1.0);
  vec3 f0 = mix(vec3(0.04), base, metal);
  float rim = pow(1.0 - nv, 5.0);
  vec3 F = f0 + (max(vec3(1.0 - rough), f0) - f0) * rim;
  vec3 r = reflect(-v,n);
  vec3 reflection = skyLight(r, rough * uSkyMip);
  // Broad studio sources model a warm high window and a cool reflected return.
  float key = pow(max(dot(r,normalize(vec3(-0.53,0.71,0.46))),0.0),mix(14.0,2.2,rough));
  float fill = pow(max(dot(r,normalize(vec3(0.74,0.28,-0.61))),0.0),mix(10.0,2.5,rough));
  vec3 studio = (vec3(1.65,1.15,0.68)*key + vec3(0.34,0.54,0.62)*fill)*(1.0-0.46*rough);
  vec3 ambient = uLightTier ? reflection : skyLight(n, uSkyMip);
  vec3 col = base * (0.18 + 2.6 * ambient) * (1.0 - metal * 0.7)
           + F * (0.16 + 4.5 * reflection + studio) + rim * vec3(0.19,0.14,0.09);
  float alpha = rough * rough, a2 = alpha * alpha;
  for (int i = 0; i < 4; ++i) {
    if (i >= uLightN) break;
    vec3 delta = uLightPos[i] - vW;
    float d2 = max(dot(delta,delta), 0.0001);
    vec3 l = delta * inversesqrt(d2), h = normalize(l+v);
    float nl = max(dot(n,l), 0.0), nh = max(dot(n,h), 0.0);
    vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(h,v),0.0,1.0), 5.0);
    float den = nh * nh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159 * den * den);
    float visibility = 0.5 / max(nl * (nv * (1.0-alpha) + alpha)
                                + nv * (nl * (1.0-alpha) + alpha), 0.001);
    vec3 diffuse = (1.0 - fresnel) * base * (1.0-metal) / 3.14159;
    col += (diffuse + fresnel * D * visibility) * nl * uLightCol[i] / (1.0 + d2 * 0.0007);
  }
  if (uGlass) {
    // The clear shards have a dark baked substrate. Light transmitted through
    // the near facet inherits the route sky and the shard's own mineral tint.
    vec3 through = refract(-v,n,1.0/1.52);
    vec3 transmitted = uLightTier ? ambient : skyLight(through, 1.0);
    float facet = dot(n, normalize(vec3(-0.52,0.74,0.42)));
    float cut = smoothstep(-0.38,0.86,facet);
    vec3 mineral = mix(sqrt(max(base,0.0)), uTint, 0.63);
    col += mineral * (0.07 + cut*cut*0.42 + 2.8*transmitted) * (0.75-0.45*rim)
         + uTint * (rim*0.83 + pow(cut,10.0)*0.48);
  }
  // The green enamel in the baked albedo lights up independently of the brass.
  float enamel = smoothstep(-0.01, 0.18, max(dye.g,dye.b) - dye.r);
  if (uGate) {
    float r = length(vRadial);
    float width = max(fwidth(r), 0.002);
    float groove = 1.0 - smoothstep(0.003, 0.003 + width, abs(r - 1.19));
    float angle = atan(vRadial.y, vRadial.x);
    enamel = max(enamel, groove * smoothstep(0.12, 0.44, cos(12.0 * angle)) * 0.75);
  }
  col += vec3(0.015,0.55,0.39) * enamel * uGlow;
  if (!uGate) col += uTint * uGlow * (0.08 + 0.42*rim);
  if (uHearth.w > 0.0) {
    vec3 toCore = uHearth.xyz-vW;
    float distance = max(length(toCore),0.0001);
    float reach = distance/uCastingRadius;
    float front = smoothstep(reach,reach+0.14,uHearth.w*1.32);
    float facing = max(0.0,dot(n,toCore/distance));
    col += vec3(0.92,0.40,0.12)*front*facing*(0.12+0.62*sqrt(base));
  }
  if (uParcel > 0.0) {
    vec3 brass = vec3(0.98,0.58,0.24);
    float glancing = pow(1.0-nv,3.7);
    col += uParcel*(brass*glancing*0.96 + sqrt(base)*0.28*(0.38+0.62*max(n.y,0.0)));
  }
  col += uEmissive * texture(uEmit, vUV).rgb;
  float column = 1.0-exp(-max(length(uEye-vW)-32.0,0.0)*0.0035);
  col = mix(col,0.028+ambient,column*0.40);
  o = vec4(col * uDim, uOpacity);
}`;

// Centroid, size and tumble parameters live in two static instance attributes.
export const DEBRIS_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 aPlacement;
layout(location=3) in vec4 aSpin;
uniform mat4 uVP;
uniform vec3 uSun;
uniform bool uLocalSun;
uniform float uTime;
uniform vec3 uStone;
uniform vec3 uSkyTint;
out vec3 vColor;
out vec3 vLocal;
void main() {
  float yaw = aSpin.x + uTime*aSpin.z;
  float roll = aSpin.y - uTime*aSpin.z*0.53;
  mat2 y = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw));
  mat2 z = mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
  vec3 p = aPos, n = aNrm;
  p.xy = z*p.xy; p.xz = y*p.xz;
  n.xy = z*n.xy; n.xz = y*n.xz;
  vec3 w = aPlacement.xyz + p*aPlacement.w;
  vec3 l = uLocalSun ? normalize(uSun-w) : uSun;
  float diffuse = max(dot(n,l),0.0);
  float grain = 0.64+0.55*aSpin.w + 0.12*sin(7.0*aPos.y+2.0*aPos.x);
  float irradiance = uLocalSun ? 1.0/(1.0+dot(uSun-w,uSun-w)*0.00042) : 0.64;
  vColor = uStone*(0.048+0.65*diffuse*irradiance)*grain + uSkyTint*(0.012+0.02*max(n.y,0.0));
  vLocal = aPos+aSpin.w*13.0;
  gl_Position = uVP * vec4(w,1);
}`;
export const DEBRIS_FRAG = `#version 300 es
precision highp float;
in vec3 vColor;
in vec3 vLocal;
out vec4 o;
${NOISE}
void main() {
  float strata = vnoise(vLocal*vec3(3.5,9.6,4.7));
  float mineral = vnoise(vLocal*21.0);
  o = vec4(vColor*(0.60+0.54*strata+0.25*mineral),0);
}`;
