(() => {
  "use strict";

  // gl_FragCoord.z is the window-space depth value; nearer fragments have
  // smaller values, so the grayscale ramp maps them to lighter pixels.
  const vertexShaderSource = `#version 300 es
    in vec3 aPosition;
    uniform mat4 uMvp;
    void main() {
      gl_Position = uMvp * vec4(aPosition, 1.0);
    }
  `;
  const fragmentShaderSource = `#version 300 es
    precision highp float;
    out vec4 outColor;
    void main() {
      float depth = gl_FragCoord.z;

      // Diese Grenzen bei Bedarf an die Szene anpassen:
      float t = smoothstep(0.45, 0.90, depth);

      // Nah = hell, fern = dunkel
      float gray = mix(0.95, 0.05, t);
      outColor = vec4(vec3(gray), 1.0);
    }
  `;

  const CAMERA_START = [0, 0, 7.2];
  const MOVE_STEP = 0.22;
  const TURN_STEP = 0.10;

  // Column-major matrix helpers; all scene transforms are composed on the CPU.
  function identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  }
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
      out[col * 4 + row] = a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] +
        a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
    }
    return out;
  }
  function translation(x, y, z) {
    const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m;
  }
  function scale(x, y, z) {
    const m = identity(); m[0] = x; m[5] = y; m[10] = z; return m;
  }
  function rotateX(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]);
  }
  function rotateY(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]);
  }
  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) * nf,-1, 0,0,2 * far * near * nf,0]);
  }
  function normalize(v) { const n = Math.hypot(...v); return v.map(x => x / n); }
  function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
  function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
  function lookAt(eye, target) {
    const forward = normalize(target.map((v, i) => v - eye[i]));
    const right = normalize(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    return new Float32Array([
      right[0],up[0],-forward[0],0, right[1],up[1],-forward[1],0,
      right[2],up[2],-forward[2],0, -dot(right,eye),-dot(up,eye),dot(forward,eye),1
    ]);
  }

  // Each builder returns a flat, non-indexed triangle list for clarity.
  function makeCube() {
    const p = [], faces = [
      [[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]], [[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]],
      [[-1,1,1],[1,1,1],[1,1,-1],[-1,1,-1]], [[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]],
      [[1,-1,1],[1,-1,-1],[1,1,-1],[1,1,1]], [[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,1,-1]]
    ];
    for (const q of faces) p.push(...q[0],...q[1],...q[2], ...q[0],...q[2],...q[3]);
    return p;
  }
  function makeOctahedron() {
    const p = [], top=[0,1,0], bottom=[0,-1,0], ring=[[1,0,0],[0,0,1],[-1,0,0],[0,0,-1]];
    for (let i=0;i<4;i++) { const a=ring[i], b=ring[(i+1)%4]; p.push(...top,...a,...b, ...bottom,...b,...a); }
    return p;
  }
  function makeSphere(rows=20, columns=28) {
    const p=[];
    function point(r,c) { const v=Math.PI*r/rows, u=2*Math.PI*c/columns; return [Math.sin(v)*Math.cos(u),Math.cos(v),Math.sin(v)*Math.sin(u)]; }
    for(let r=0;r<rows;r++) for(let c=0;c<columns;c++) {
      const a=point(r,c), b=point(r+1,c), d=point(r,c+1), e=point(r+1,c+1);
      p.push(...a,...b,...d, ...d,...b,...e);
    }
    return p;
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(message || "Shader konnte nicht kompiliert werden.");
    }
    return shader;
  }
  function createProgram(gl) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);
    const program = gl.createProgram();
    gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Programm-Link fehlgeschlagen.");
    return program;
  }
  function uploadMesh(gl, program, positions) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, count: positions.length / 3 };
  }

  function init() {
    const canvas = document.getElementById("glCanvas");
    const status = document.getElementById("status");
    const reportError = error => {
      console.error("Z-Buffer:", error);
      status.textContent = `Darstellung nicht verfügbar: ${error.message || error}`;
      status.classList.add("visible");
    };
    try {
      const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true });
      if (!gl) throw new Error("WebGL 2 ist in diesem Browser nicht verfügbar.");
      const program = createProgram(gl);
      gl.useProgram(program);
      const mvpLocation = gl.getUniformLocation(program, "uMvp");
      const objects = [
        { mesh: uploadMesh(gl, program, makeCube()), position: [-0.48, 0.00, -0.72], size: [0.91,0.91,0.91], turn: 0.30 },
        { mesh: uploadMesh(gl, program, makeSphere()), position: [0.05, 0.10, 0.00], size: [0.91,0.91,0.91], turn: 0 },
        { mesh: uploadMesh(gl, program, makeOctahedron()), position: [0.55, -0.02, -1.45], size: [1.17,1.17,1.17], turn: -0.26 }
      ];

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.clearDepth(1.0);
      gl.disable(gl.CULL_FACE);

      let cameraX = CAMERA_START[0], cameraY = CAMERA_START[1];
      let sceneX = -0.12, sceneY = 0.20;
      function render() {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(1, Math.round(rect.width * dpr));
        const height = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        gl.viewport(0, 0, width, height);
        gl.clearColor(0.055, 0.067, 0.071, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        // Tighten the clipping interval around this scene to make its depth
        // differences visible across the [0, 1] window-depth range.
        const projection = perspective(Math.PI / 4, width / height, 3.5, 14);
        const view = lookAt([cameraX,cameraY,CAMERA_START[2]], [cameraX,cameraY,0]);
        const scene = multiply(rotateY(sceneY), rotateX(sceneX));
        const vp = multiply(projection, view);
        for (const item of objects) {
          const model = multiply(scene, multiply(translation(...item.position), multiply(rotateY(item.turn), scale(...item.size))));
          const mvp = multiply(vp, model);
          gl.uniformMatrix4fv(mvpLocation, false, mvp);
          gl.bindVertexArray(item.mesh.vao);
          gl.drawArrays(gl.TRIANGLES, 0, item.mesh.count);
        }
        gl.bindVertexArray(null);
      }

      // WASD translates both eye and look target in the camera's XY plane.
      // Arrow keys alter the shared scene transform so relative depths remain clear.
      window.addEventListener("keydown", event => {
        if (event.target.matches("input,textarea,select,button,[contenteditable='true']")) return;
        const key = event.key.toLowerCase();
        let handled = true;
        if (key === "w") cameraY += MOVE_STEP;
        else if (key === "s") cameraY -= MOVE_STEP;
        else if (key === "a") cameraX -= MOVE_STEP;
        else if (key === "d") cameraX += MOVE_STEP;
        else if (event.key === "ArrowLeft") sceneY -= TURN_STEP;
        else if (event.key === "ArrowRight") sceneY += TURN_STEP;
        else if (event.key === "ArrowUp") sceneX -= TURN_STEP;
        else if (event.key === "ArrowDown") sceneX += TURN_STEP;
        else handled = false;
        if (handled) { event.preventDefault(); render(); }
      });
      window.addEventListener("resize", render, { passive: true });
      render();
    } catch (error) {
      reportError(error);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
