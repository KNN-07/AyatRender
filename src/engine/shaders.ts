export const vertex = `#version 300 es
layout(location = 0) in vec2 position;
layout(location = 1) in vec2 uv;
uniform vec4 projection;
uniform bool layer;
out vec2 texCoord;
void main() {
  if (layer) {
    texCoord = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
    gl_Position = vec4(texCoord * 2. - 1., 0., 1.);
  } else {
    texCoord = uv;
    gl_Position = vec4(position * projection.xy + projection.zw, 0., 1.);
  }
}`

// Premultiplied alpha throughout. The extended color and alpha codes follow
// ayatsuri-format's enums and the MIT ayatsuri-core::compose equations.
export const fragment = (extended: boolean) => `#version 300 es
precision highp float;
uniform sampler2D page;
uniform sampler2D mask;
uniform sampler2D backdrop;
uniform vec4 multiply;
uniform vec3 screen;
uniform int clipping;
uniform int colorMode;
uniform int alphaMode;
in vec2 texCoord;
out vec4 pixel;

float lum(vec3 c) { return dot(c, vec3(.30,.59,.11)); }
float low(vec3 c) { return min(min(c.x,c.y),c.z); }
float high(vec3 c) { return max(max(c.x,c.y),c.z); }
vec3 color(vec3 s, vec3 b) {
  if (colorMode == 3) return min(s+b,1.);
  if (colorMode == 4) return s+b;
  if (colorMode == 5) return min(s,b);
  if (colorMode == 6) return s*b;
  if (colorMode == 7) return 1.-min((1.-b)/max(s,1.e-6),1.);
  if (colorMode == 8) return max(s+b-1.,0.);
  if (colorMode == 9) return max(s,b);
  if (colorMode == 10) return s+b-s*b;
  if (colorMode == 11) return min(b/max(1.-s,1.e-6),1.);
  if (colorMode == 12 || colorMode == 14)
    return mix(2.*s*b, 1.-2.*(1.-b)*(1.-s), step(.5, colorMode == 12 ? b : s));
  if (colorMode == 13) {
    vec3 d = mix(((16.*b-12.)*b+4.)*b,sqrt(b),step(.25,b));
    return mix(b-(1.-2.*s)*b*(1.-b),b+(2.*s-1.)*(d-b),step(.5,s));
  }
  if (colorMode == 15) return clamp(b+2.*s-1.,0.,1.);
  if (colorMode == 16 || colorMode == 17) {
    if (colorMode == 16) s = (s-low(s)) * (high(b)-low(b))/max(high(s)-low(s),1.e-6);
    float l = lum(b);
    vec3 t = s + (l-lum(s));
    if (low(t)<0.) t = l+(t-l)*l/max(l-low(t),1.e-6);
    if (high(t)>1.) t = l+(t-l)*(1.-l)/max(high(t)-l,1.e-6);
    return t;
  }
  return s;
}

vec4 composite(vec4 src, vec4 dst) {
  float a = src.a, b = dst.a;
  vec3 s = min(src.rgb / max(a,1.e-6),1.);
  vec3 d = min(dst.rgb / max(b,1.e-6),1.);
  float both = a*b;
  if (alphaMode == 3) both = min(a,b);
  if (alphaMode == 4) both = max(a+b-1.,0.);
  float srcOnly = alphaMode == 1 ? 0. : a-both;
  float dstOnly = b-both;
  if (alphaMode == 2) { both = 0.; dstOnly = 0.; }
  return vec4(both*color(s,d)+srcOnly*s+dstOnly*d, both+srcOnly+dstOnly);
}

void main() {
  vec4 t = texture(page, texCoord);
  t.rgb *= multiply.rgb;
  t.rgb += screen * (t.a - t.rgb);
  t *= multiply.a;
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (clipping != 0) {
    float m = texelFetch(mask, p, 0).a;
    t *= clipping == 1 ? m : 1.-m;
  }
  pixel = t;
  ${extended ? 'if (colorMode > 2 || alphaMode != 0) pixel = composite(t,texelFetch(backdrop,p,0));' : ''}
}`
