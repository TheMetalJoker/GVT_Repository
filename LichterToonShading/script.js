(() => {
  "use strict";

  const VERTEX_SHADER = `#version 300 es
    in vec3 aPosition;
    in vec3 aNormal;
    uniform mat4 uModel;
    uniform mat4 uView;
    uniform mat4 uProjection;
    uniform mat3 uNormalMatrix;
    out vec3 vPositionEye;
    out vec3 vNormalEye;
    void main() {
      vec4 eyePosition = uView * uModel * vec4(aPosition, 1.0);
      vPositionEye = eyePosition.xyz;
      vNormalEye = normalize(uNormalMatrix * aNormal);
      gl_Position = uProjection * eyePosition;
    }
  `;

  const FRAGMENT_SHADER = `#version 300 es
    precision highp float;
    struct Light { vec3 position; vec3 color; };
    uniform Light uLights[2];
    uniform vec3 uAmbient;
    uniform vec3 uKa;
    uniform vec3 uKd;
    uniform vec3 uKs;
    uniform float uShininess;
    uniform bool uToon;
    in vec3 vPositionEye;
    in vec3 vNormalEye;
    out vec4 outColor;

    float toonLevel(float intensity) {
      if (intensity > 0.82) return 1.0;
      if (intensity > 0.52) return 0.72;
      if (intensity > 0.22) return 0.44;
      return 0.16;
    }

    void main() {
      vec3 n = normalize(vNormalEye);
      vec3 viewDirection = normalize(-vPositionEye);
      vec3 result = uAmbient * uKa;
      for (int i = 0; i < 2; ++i) {
        vec3 lightDirection = normalize(uLights[i].position - vPositionEye);
        float diffuse = max(dot(n, lightDirection), 0.0);
        float litDiffuse = uToon ? toonLevel(diffuse) : diffuse;
        vec3 reflected = reflect(-lightDirection, n);
        float specular = pow(max(dot(reflected, viewDirection), 0.0), uShininess);
        if (uToon) specular = specular > 0.48 ? 0.8 : 0.0;
        result += uLights[i].color * (uKd * litDiffuse + uKs * specular);
      }
      outColor = vec4(clamp(result, 0.0, 1.0), 1.0);
    }
  `;

  const LIGHT_RADIUS = 3.35;
  const LIGHT_STEP = Math.PI / 12;

  // Spaltenweise 4x4-Matrizen wie WebGL sie erwartet.
  const Mat4 = {
    identity() { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); },
    multiply(a, b) {
      const out = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return out;
    },
    translation(x, y, z) { const m = this.identity(); m[12] = x; m[13] = y; m[14] = z; return m; },
    scale(x, y, z) { const m = this.identity(); m[0] = x; m[5] = y; m[10] = z; return m; },
    rotateX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]); },
    rotateY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]); },
    perspective(fov, aspect, near, far) {
      const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
      return new Float32Array([f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) * nf,-1, 0,0,2 * far * near * nf,0]);
    },
    lookAt(eye, target) {
      const z = normalize(subtract(eye, target));
      const x = normalize(cross([0, 1, 0], z));
      const y = cross(z, x);
      return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
        -dot(x, eye),-dot(y, eye),-dot(z, eye),1]);
    }
  };

  function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
  function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
  function subtract(a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
  function normalize(v) { const length = Math.hypot(...v) || 1; return v.map(value => value / length); }

  // Erzeugt nicht-indizierte Dreiecke samt geglätteten Oberflächennormalen.
  function triangleMesh(triangles) {
    const data = [];
    for (const triangle of triangles) for (const vertex of triangle) data.push(...vertex.position, ...vertex.normal);
    return new Float32Array(data);
  }
  function makeSphere(rows = 28, columns = 36) {
    const triangles = [];
    const point = (r, c) => {
      const theta = Math.PI * r / rows, phi = 2 * Math.PI * c / columns;
      const normal = [Math.sin(theta)*Math.cos(phi), Math.cos(theta), Math.sin(theta)*Math.sin(phi)];
      return { position: normal, normal };
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
      const a=point(r,c), b=point(r+1,c), d=point(r,c+1), e=point(r+1,c+1);
      triangles.push([a,b,d], [d,b,e]);
    }
    return triangleMesh(triangles);
  }
  function makeTorus(major = 0.78, minor = 0.27, rings = 48, sides = 18) {
    const triangles = [];
    const point = (u, v) => {
      const cu=Math.cos(u), su=Math.sin(u), cv=Math.cos(v), sv=Math.sin(v);
      const normal=[cu*cv, sv, su*cv];
      return { position: [(major+minor*cv)*cu, minor*sv, (major+minor*cv)*su], normal };
    };
    for (let i=0;i<rings;i++) for (let j=0;j<sides;j++) {
      const u=i*2*Math.PI/rings, un=(i+1)*2*Math.PI/rings, v=j*2*Math.PI/sides, vn=(j+1)*2*Math.PI/sides;
      const a=point(u,v), b=point(un,v), d=point(u,vn), e=point(un,vn);
      triangles.push([a,b,d], [d,b,e]);
    }
    return triangleMesh(triangles);
  }
  function makePlane() {
    const n = [0,1,0], a={position:[-3,0,-2],normal:n}, b={position:[3,0,-2],normal:n};
    const c={position:[3,0,2],normal:n}, d={position:[-3,0,2],normal:n};
    return triangleMesh([[a,c,b],[a,d,c]]);
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader-Fehler: ${message}`);
    }
    return shader;
  }
  function createProgram(gl) {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    gl.deleteShader(vertex); gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Programm-Linkfehler: ${gl.getProgramInfoLog(program)}`);
    return program;
  }
  function uploadMesh(gl, program, data) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPosition"), normal = gl.getAttribLocation(program, "aNormal");
    gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(normal); gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
    return { vao, count: data.length / 6 };
  }
  function normalMatrix(viewModel) {
    // Inverse-Transpose der oberen 3x3-Matrix für korrekt transformierte Normalen.
    const a=viewModel[0],b=viewModel[4],c=viewModel[8],d=viewModel[1],e=viewModel[5],f=viewModel[9],g=viewModel[2],h=viewModel[6],i=viewModel[10];
    const A=e*i-f*h, B=f*g-d*i, C=d*h-e*g, det=a*A+b*B+c*C;
    if (Math.abs(det) < 1e-8) return new Float32Array([1,0,0,0,1,0,0,0,1]);
    const q=1/det;
    return new Float32Array([A*q,(c*h-b*i)*q,(b*f-c*e)*q, B*q,(a*i-c*g)*q,(c*d-a*f)*q, C*q,(b*g-a*h)*q,(a*e-b*d)*q]);
  }

  function init() {
    const canvas = document.getElementById("glCanvas");
    const status = document.getElementById("status");
    const modeLabel = document.getElementById("modeLabel");
    const fail = error => {
      console.error("ESA Beleuchtung:", error);
      status.textContent = `WebGL konnte nicht gestartet werden: ${error.message || error}`;
      status.classList.add("visible");
    };
    try {
      const gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
      if (!gl) throw new Error("Dieser Browser stellt keinen WebGL-2-Kontext bereit.");
      const program = createProgram(gl);
      const uniform = name => gl.getUniformLocation(program, name);
      const uniforms = {
        model:uniform("uModel"), view:uniform("uView"), projection:uniform("uProjection"), normal:uniform("uNormalMatrix"),
        ambient:uniform("uAmbient"), ka:uniform("uKa"), kd:uniform("uKd"), ks:uniform("uKs"), shine:uniform("uShininess"), toon:uniform("uToon"),
        lights:[0,1].map(i => ({ position:uniform(`uLights[${i}].position`), color:uniform(`uLights[${i}].color`) }))
      };
      const meshes = {
        sphere:uploadMesh(gl, program, makeSphere()),
        torus:uploadMesh(gl, program, makeTorus()),
        plane:uploadMesh(gl, program, makePlane())
      };
      const objects = [
        { mesh:meshes.torus, model:Mat4.multiply(Mat4.translation(0,0.77,0),Mat4.rotateX(Math.PI/2)), material:{ka:[0.24,0.035,0.025],kd:[0.86,0.12,0.09],ks:[0.62,0.62,0.62],shine:38} },
        { mesh:meshes.sphere, model:Mat4.multiply(Mat4.translation(-1.25,0.53,0),Mat4.scale(0.52,0.52,0.52)), material:{ka:[0.025,0.18,0.065],kd:[0.12,0.72,0.28],ks:[0.22,0.22,0.22],shine:24} },
        { mesh:meshes.sphere, model:Mat4.multiply(Mat4.translation(1.25,0.53,0),Mat4.scale(0.52,0.52,0.52)), material:{ka:[0.025,0.07,0.22],kd:[0.12,0.32,0.88],ks:[0.34,0.34,0.34],shine:32} },
        { mesh:meshes.plane, model:Mat4.identity(), material:{ka:[0.48,0.48,0.46],kd:[0.58,0.58,0.56],ks:[0,0,0],shine:8} }
      ];
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.disable(gl.CULL_FACE); gl.useProgram(program);
      gl.uniform3fv(uniforms.ambient, [0.27,0.27,0.27]);
      const lightAngle = [Math.PI/4, Math.PI/4 + Math.PI];
      const lightColors = [[1,1,1],[1,1,1]];
      const eye=[1.71,2.15,6.99];
      let toon = false;

      function updateLights(view) {
        for (let i=0;i<2;i++) {
          const world = [LIGHT_RADIUS*Math.cos(lightAngle[i]), 2.5, LIGHT_RADIUS*Math.sin(lightAngle[i])];
          const eye = [view[0]*world[0]+view[4]*world[1]+view[8]*world[2]+view[12],
                       view[1]*world[0]+view[5]*world[1]+view[9]*world[2]+view[13],
                       view[2]*world[0]+view[6]*world[1]+view[10]*world[2]+view[14]];
          gl.uniform3fv(uniforms.lights[i].position, eye);
          gl.uniform3fv(uniforms.lights[i].color, lightColors[i]);
        }
      }
      function render() {
        const rect=canvas.getBoundingClientRect(), dpr=Math.min(window.devicePixelRatio||1,2);
        const width=Math.max(1,Math.round(rect.width*dpr)), height=Math.max(1,Math.round(rect.height*dpr));
        if (canvas.width!==width || canvas.height!==height) { canvas.width=width; canvas.height=height; }
        gl.viewport(0,0,width,height); gl.clearColor(0.055,0.067,0.071,1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        const view=Mat4.lookAt(eye,[0,0.68,0]), projection=Mat4.perspective(Math.PI/4,width/height,0.1,40);
        gl.useProgram(program); gl.uniformMatrix4fv(uniforms.view,false,view); gl.uniformMatrix4fv(uniforms.projection,false,projection);
        gl.uniform1i(uniforms.toon,toon?1:0); updateLights(view);
        for (const item of objects) {
          const viewModel=Mat4.multiply(view,item.model);
          gl.uniformMatrix4fv(uniforms.model,false,item.model);
          gl.uniformMatrix3fv(uniforms.normal,false,normalMatrix(viewModel));
          gl.uniform3fv(uniforms.ka,item.material.ka); gl.uniform3fv(uniforms.kd,item.material.kd); gl.uniform3fv(uniforms.ks,item.material.ks);
          gl.uniform1f(uniforms.shine,item.material.shine);
          gl.bindVertexArray(item.mesh.vao); gl.drawArrays(gl.TRIANGLES,0,item.mesh.count);
        }
        gl.bindVertexArray(null);
      }
      function updateMode() { modeLabel.textContent=`Modus: ${toon ? "Toon / Cel" : "Phong"}`; }
      window.addEventListener("keydown", event => {
        const key=event.key.toLowerCase();
        if ((key === "l" || key === "t") && event.repeat) return;
        if (key === "l") {
          lightAngle[0]=(lightAngle[0]+LIGHT_STEP)%(2*Math.PI);
          lightAngle[1]=(lightAngle[1]+LIGHT_STEP)%(2*Math.PI);
          render();
        } else if (key === "t") {
          toon=!toon;
          updateMode();
          render();
        }
      });
      window.addEventListener("resize",render);
      render();
    } catch (error) { fail(error); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",init,{once:true});
  else init();
})();
