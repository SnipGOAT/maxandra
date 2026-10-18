import { useEffect, useRef } from 'react'
import { useChatStore } from '../../store/useChatStore'

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_time;
uniform vec2 u_resolution;
uniform vec2 u_mouse;
uniform float u_speaker_level;
uniform float u_reaction_ripple;

out vec4 fragColor;

float vibrant(float v) {
  return smoothstep(0.1, 0.9, v);
}

vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = dot(hash22(i), vec2(0.5));
  float b = dot(hash22(i + vec2(1.0, 0.0)), vec2(0.5));
  float c = dot(hash22(i + vec2(0.0, 1.0)), vec2(0.5));
  float d = dot(hash22(i + vec2(1.0, 1.0)), vec2(0.5));
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  float frequency = 0.0;
  float persistence = 0.6;
  for (int i = 0; i < 5; i++) {
    frequency += 1.0;
    value += amplitude * noise(p * frequency);
    amplitude *= persistence;
    p += vec2(37.0, 11.0) * 0.02 * u_speaker_level;
  }
  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  uv.x *= u_resolution.x / u_resolution.y;

  vec2 mouse = u_mouse / u_resolution.xy;
  mouse.x *= u_resolution.x / u_resolution.y;

  vec2 rippleCenter = vec2(mouse.x, 1.0 - mouse.y);
  float rippleDist = length(uv - rippleCenter);
  float ripple = u_reaction_ripple * exp(-rippleDist * 50.0) * 0.3;

  vec2 flow = vec2(
    fbm(uv * 1.5 + u_time * 0.03 + ripple),
    fbm(uv * 1.5 + u_time * 0.02 + 3.14 + ripple)
  );
  flow += vec2(
    fbm(uv * 2.8 + u_time * 0.08 + ripple * 2.0),
    fbm(uv * 2.6 + u_time * 0.07 + 3.14 + ripple * 2.0)
  );

  vec3 color1 = vec3(0.2, 0.8, 0.9);
  vec3 color2 = vec3(0.9, 0.3, 0.8);
  vec3 color3 = vec3(0.6, 0.9, 0.4);

  float mix1 = sin(flow.x + u_time * 0.5 + ripple) * 0.5 + 0.5;
  float mix2 = cos(flow.y + u_time * 0.3 + ripple) * 0.5 + 0.5;
  float mix3 = sin(length(uv - 0.5) * 3.0 - u_time * 0.2 + ripple) * 0.5 + 0.5;

  vec3 color = mix(color1, color2, mix1);
  color = mix(color, color3, mix2 * 0.7);
  color = mix(color, color * 1.3, mix3 * 0.5);

  float speakerInfluence = 0.3 + u_speaker_level * 0.7;
  color *= speakerInfluence;

  float vignette = 1.0 - smoothstep(0.6, 1.0, length(uv - 0.5));
  fragColor = vec4(color, alpha);
}
`

export function Aurora() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animationIdRef = useRef<number>(0)
  const glRef = useRef<WebGL2RenderingContext | null>(null)
  const programRef = useRef<WebGLProgram | null>(null)
  const startTimeRef = useRef<number>(0)
  const mouseRef = useRef<{ x: number; y: number; targetX: number; targetY: number }>({ x: 0, y: 0, targetX: 0, targetY: 0 })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: true,
      premultipliedAlpha: false,
    })
    if (!gl) return

    glRef.current = gl

    const compileShader = (type: number, source: string): WebGLShader | null => {
      const shader = gl.createShader(type)
      if (!shader) return null
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        void gl.getShaderInfoLog(shader)
        gl.deleteShader(shader)
        return null
      }
      return shader
    }

    const vertShader = compileShader(gl.VERTEX_SHADER, VERTEX_SHADER)
    const fragShader = compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    if (!vertShader || !fragShader) return

    const program = gl.createProgram()
    if (!program) return
    gl.attachShader(program, vertShader)
    gl.attachShader(program, fragShader)
    gl.linkProgram(program)

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      void gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      return
    }

    gl.deleteShader(vertShader)
    gl.deleteShader(fragShader)

    programRef.current = program

    const quadVertices = new Float32Array([
      -1, -1,
      1, -1,
      -1, 1,
      -1, 1,
      1, -1,
      1, 1,
    ])

    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, quadVertices, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    const uniforms = {
      u_time: gl.getUniformLocation(program, 'u_time'),
      u_resolution: gl.getUniformLocation(program, 'u_resolution'),
      u_mouse: gl.getUniformLocation(program, 'u_mouse'),
      u_speaker_level: gl.getUniformLocation(program, 'u_speaker_level'),
      u_reaction_ripple: gl.getUniformLocation(program, 'u_reaction_ripple'),
    }

    const resizeCanvas = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = canvas.offsetWidth * dpr
      canvas.height = canvas.offsetHeight * dpr
      gl.viewport(0, 0, canvas.width, canvas.height)
    }

    resizeCanvas()
    window.addEventListener('resize', resizeCanvas)

    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      mouseRef.current.targetX = (e.clientX - rect.left) * (window.devicePixelRatio || 1)
      mouseRef.current.targetY = canvas.height - (e.clientY - rect.top) * (window.devicePixelRatio || 1)
    }

    canvas.addEventListener('mousemove', handleMouseMove)

    startTimeRef.current = performance.now()

    const render = () => {
      const elapsed = (performance.now() - startTimeRef.current) * 0.001

      mouseRef.current.x = mouseRef.current.x * 0.9 + mouseRef.current.targetX * 0.1
      mouseRef.current.y = mouseRef.current.y * 0.9 + mouseRef.current.targetY * 0.1

      const uSpeaker = useChatStore.getState().speakerLevel
      const reactionRipple = useChatStore.getState().reactionRipple
      if (reactionRipple > 0.001) {
        useChatStore.setState({ reactionRipple: reactionRipple * 0.9 })
      }
      gl.useProgram(program)
      gl.bindVertexArray(vao)

      gl.uniform1f(uniforms.u_time, elapsed)
      gl.uniform2f(uniforms.u_resolution, canvas.width, canvas.height)
      gl.uniform2f(uniforms.u_mouse, mouseRef.current.x, mouseRef.current.y)
      gl.uniform1f(uniforms.u_speaker_level, uSpeaker)
      gl.uniform1f(uniforms.u_reaction_ripple, reactionRipple)

      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.clear(gl.COLOR_BUFFER_BIT)

      gl.drawArrays(gl.TRIANGLES, 0, 6)

      animationIdRef.current = requestAnimationFrame(render)
    }

    render()

    return () => {
      cancelAnimationFrame(animationIdRef.current)
      window.removeEventListener('resize', resizeCanvas)
      canvas.removeEventListener('mousemove', handleMouseMove)
      gl.bindBuffer(gl.ARRAY_BUFFER, null)
      gl.bindVertexArray(null)
      gl.deleteBuffer(vbo)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
      glRef.current = null
      programRef.current = null
    }
  }, [])

  return <canvas ref={canvasRef} className="aurora-webgl" aria-hidden="true" />
}
