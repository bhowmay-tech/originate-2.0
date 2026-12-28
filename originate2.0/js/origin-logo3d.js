/* ORIGINATE 2.0 — Styled 3D ORIGIN Logo (Three.js extruded brushed metal + orbiting hex traces)
 * Reuses the exact traced vector geometry from assets/origin-logo.png.
 * Automatically mounts on:
 *   - #logo3dBg     (ambient background behind login gate & dashboard)
 *   - .logo3d-badge (compact interactive 3D emblem inside header / login card)
 */
(function () {
  const SHAPES = [
    { o: [[0.8075,-0.5501],[0.6775,-0.4623],[0.6589,-0.4623],[0.2513,-0.7307],[-0.0356,-0.9267],[0.241,-0.9257]], h: [], t: 0 },
    { o: [[-0.7931,-0.549],[-0.242,-0.9185],[-0.2276,-0.9236],[-0.2276,-0.7554],[-0.2348,-0.741],[-0.6507,-0.4623],[-0.6662,-0.4634]], h: [], t: 0 },
    { o: [[-0.5898,-0.3808],[-0.1698,-0.6605],[-0.081,-0.5212],[-0.081,-0.516],[-0.4309,-0.2807],[-0.4453,-0.2828]], h: [], t: 0 },
    { o: [[0.3246,-0.0237],[0.3173,-0.033],[0.3173,-0.0444],[0.3204,-0.0495],[0.3338,-0.0568],[0.3462,-0.0547],[0.3514,-0.0516],[0.3555,-0.0444],[0.3555,-0.033],[0.3514,-0.0258],[0.3421,-0.0206],[0.3318,-0.0206]], h: [], t: 1 },
    { o: [[0.1863,0.0743],[0.1852,-0.0537],[0.2162,-0.0537],[0.2162,0.0134],[0.2203,0.0155],[0.2214,0.0114],[0.2276,0.0052],[0.2668,-0.0547],[0.2988,-0.0547],[0.2998,0.0733],[0.2657,0.0733],[0.2657,0.0052],[0.2626,0.0031],[0.2286,0.0568],[0.2152,0.0743]], h: [], t: 1 },
    { o: [[0.1295,0.0743],[0.1285,-0.0537],[0.1605,-0.0547],[0.1605,0.0733]], h: [], t: 1 },
    { o: [[0.0222,0.0712],[0.0057,0.0619],[-0.0108,0.0402],[-0.015,0.0268],[-0.015,-0.0072],[-0.0108,-0.0196],[0.0005,-0.0372],[0.0181,-0.0495],[0.0304,-0.0526],[0.0325,-0.0547],[0.0676,-0.0547],[0.0707,-0.0516],[0.0748,-0.0516],[0.0893,-0.0444],[0.1037,-0.0299],[0.112,-0.0144],[0.1109,0.0186],[0.0449,0.0186],[0.0439,-0.0041],[0.0459,-0.0062],[0.0769,-0.0052],[0.08,-0.0083],[0.0717,-0.0206],[0.0614,-0.0258],[0.0511,-0.0279],[0.0335,-0.0227],[0.0212,-0.0093],[0.016,0.0072],[0.0191,0.0248],[0.0335,0.0423],[0.0428,0.0454],[0.0573,0.0454],[0.0676,0.0402],[0.0738,0.032],[0.0769,0.031],[0.1078,0.031],[0.1099,0.0351],[0.1068,0.0402],[0.1068,0.0444],[0.0996,0.0557],[0.0924,0.063],[0.0686,0.0743],[0.0325,0.0743]], h: [], t: 1 },
    { o: [[-0.0645,0.0743],[-0.0655,-0.0537],[-0.0335,-0.0547],[-0.0315,-0.0526],[-0.0315,0.0722],[-0.0335,0.0743]], h: [], t: 1 },
    { o: [[-0.1739,0.0743],[-0.1749,-0.0537],[-0.1409,-0.0537],[-0.1409,-0.0083],[-0.1378,-0.0062],[-0.1326,-0.0124],[-0.1089,-0.0547],[-0.0748,-0.0547],[-0.0738,-0.0516],[-0.08,-0.0392],[-0.0862,-0.032],[-0.0965,-0.0103],[-0.1006,-0.0062],[-0.0996,-0.0031],[-0.0841,0.0052],[-0.0779,0.0144],[-0.0738,0.0258],[-0.0738,0.0402],[-0.081,0.0578],[-0.0893,0.066],[-0.112,0.0743]], h: [[[-0.1409,0.0454],[-0.1388,0.0475],[-0.1213,0.0475],[-0.113,0.0444],[-0.1078,0.0361],[-0.1078,0.0279],[-0.1109,0.0217],[-0.1182,0.0165],[-0.1388,0.0165],[-0.1409,0.0186]]], t: 1 },
    { o: [[-0.2595,0.0774],[-0.2657,0.0743],[-0.2761,0.0743],[-0.2884,0.0691],[-0.3008,0.0619],[-0.308,0.0547],[-0.3215,0.031],[-0.3215,0.0248],[-0.3235,0.0217],[-0.3235,-0.0021],[-0.3215,-0.0052],[-0.3215,-0.0114],[-0.3142,-0.0258],[-0.3008,-0.0423],[-0.2761,-0.0547],[-0.2626,-0.0547],[-0.2606,-0.0568],[-0.2554,-0.0568],[-0.2523,-0.0547],[-0.2389,-0.0547],[-0.2172,-0.0444],[-0.2038,-0.031],[-0.1945,-0.0144],[-0.1945,-0.0072],[-0.1914,-0.0041],[-0.1914,0.0258],[-0.2018,0.0475],[-0.2172,0.064],[-0.2276,0.0702],[-0.2358,0.0712],[-0.2389,0.0743],[-0.2482,0.0743]], h: [[[-0.2688,0.0454],[-0.2482,0.0454],[-0.242,0.0433],[-0.2296,0.031],[-0.2265,0.0248],[-0.2234,0.0093],[-0.2286,-0.0103],[-0.242,-0.0237],[-0.2503,-0.0258],[-0.2668,-0.0258],[-0.2771,-0.0206],[-0.2874,-0.0072],[-0.2874,-0.0031],[-0.2905,0.001],[-0.2905,0.0186],[-0.2833,0.0341],[-0.275,0.0423]]], t: 1 },
    { o: [[0.6176,0.2848],[0.4835,0.1981],[0.4639,0.1754],[0.4608,-0.2663],[0.0057,-0.5686],[-0.2214,-0.9154],[-0.2172,-0.9216],[0.6166,-0.3695],[0.6218,-0.3529],[0.6176,-0.2415]], h: [], t: 0 },
    { o: [[-0.8591,0.5036],[-0.8602,-0.485],[-0.856,-0.4861],[-0.7291,-0.4025],[-0.7147,-0.3849],[-0.7147,0.4025],[-0.726,0.4169]], h: [], t: 0 },
    { o: [[0.8695,0.5067],[0.7384,0.42],[0.7239,0.3983],[0.7239,-0.3839],[0.7343,-0.3994],[0.8725,-0.4871],[0.8736,0.5057]], h: [], t: 0 },
    { o: [[0.0882,0.5315],[0.242,0.4252],[0.4525,0.289],[0.469,0.2941],[0.6084,0.387],[0.5475,0.4324],[0.1791,0.678]], h: [], t: 0 },
    { o: [[0.8003,0.5728],[0.2451,0.9432],[0.2317,0.9401],[-0.6042,0.3849],[-0.6084,0.3715],[-0.6084,-0.2786],[-0.5949,-0.2755],[-0.4556,-0.1806],[-0.4494,-0.1651],[-0.4505,0.2704],[-0.4463,0.2797],[-0.017,0.5624],[0.0088,0.5924],[0.2368,0.9329],[0.243,0.904],[0.2461,0.7575],[0.6589,0.4799],[0.6734,0.483],[0.7879,0.5593]], h: [], t: 0 },
    { o: [[0.0562,0.9463],[-0.2224,0.9474],[-0.4752,0.7843],[-0.791,0.5717],[-0.662,0.485],[-0.6434,0.484]], h: [], t: 0 },
  ];

  function buildStudioEnv(renderer) {
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(
      new THREE.BoxGeometry(20, 20, 20),
      new THREE.MeshBasicMaterial({ color: 0x0b0b0c, side: THREE.BackSide })
    ));
    const panels = [
      [0, 6, 0, 8, 1, 6, 1.0],
      [-7, 1, 2, 1, 5, 6, 0.9],
      [7, -1, -2, 1, 4, 8, 0.65],
      [0, 0, -8, 10, 3, 1, 0.45],
      [2, -6, 4, 6, 1, 3, 0.3],
    ];
    panels.forEach(([x, y, z, w, h, d, b]) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(b, b * 1.01, b * 1.04) })
      );
      m.position.set(x, y, z);
      envScene.add(m);
    });
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
    return tex;
  }

  function createLogoMeshGroup() {
    const faceMat = new THREE.MeshStandardMaterial({ color: 0xb2b2ad, roughness: 0.32, metalness: 0.88, envMapIntensity: 1.15 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.14, metalness: 1.0, envMapIntensity: 1.6 });
    const textMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24, metalness: 0.22, emissive: 0xa8a8a3, envMapIntensity: 0.8 });

    const group = new THREE.Group();
    SHAPES.forEach(sh => {
      const shape = new THREE.Shape(sh.o.map(([x, y]) => new THREE.Vector2(x, y)));
      sh.h.forEach(h => shape.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y)))));
      const depth = sh.t ? 0.08 : 0.22;
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth, bevelEnabled: true,
        bevelThickness: sh.t ? 0.014 : 0.032,
        bevelSize: sh.t ? 0.007 : 0.018,
        bevelSegments: 3, curveSegments: 4,
      });
      geo.translate(0, 0, -depth / 2 + (sh.t ? 0.12 : 0));
      geo.computeBoundingBox();
      const c = new THREE.Vector3();
      geo.boundingBox.getCenter(c);
      geo.translate(-c.x, -c.y, 0);
      const m = new THREE.Mesh(geo, sh.t ? textMat : [faceMat, sideMat]);
      m.position.set(c.x, c.y, 0);
      group.add(m);
    });
    return group;
  }

  function hexLine(r, opacity) {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
    }
    return new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity })
    );
  }

  function mountCanvas(canvas, opts = {}) {
    if (!canvas || !window.THREE) return;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch { return; }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0, opts.ambient ? 6.2 : 4.2);

    scene.add(new THREE.AmbientLight(0xffffff, 0.22));
    const key = new THREE.DirectionalLight(0xffffff, 0.95); key.position.set(-3, 4, 5); scene.add(key);
    const rim = new THREE.DirectionalLight(0xd8e6ff, 1.15); rim.position.set(4, -2, -3); scene.add(rim);
    const glint = new THREE.PointLight(0xffffff, 1.4, 14); glint.position.set(1.2, 1.2, 3.2); scene.add(glint);

    scene.environment = buildStudioEnv(renderer);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = opts.ambient ? 0.95 : 1.15;

    const root = new THREE.Group();
    const logo = createLogoMeshGroup();
    const r1 = hexLine(1.30, opts.ambient ? 0.20 : 0.34);
    const r2 = hexLine(1.50, opts.ambient ? 0.10 : 0.18);
    root.add(logo, r1, r2);
    scene.add(root);

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    window.addEventListener("pointermove", e => {
      pointer.tx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointer.ty = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    }, { passive: true });

    function resize() {
      const rect = canvas.parentElement?.getBoundingClientRect();
      const w = opts.ambient ? window.innerWidth : Math.max(40, rect?.width || 120);
      const h = opts.ambient ? window.innerHeight : Math.max(40, rect?.height || 120);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (opts.ambient) {
        const visH = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const visW = visH * camera.aspect;
        const sc = Math.min(visW * 0.24, visH * 0.26);
        root.scale.setScalar(sc);
        root.position.set(visW * 0.28, -visH * 0.04, -0.4);
      } else {
        root.scale.setScalar(1.0);
        root.position.set(0, 0, 0);
      }
    }
    resize();
    window.addEventListener("resize", resize);

    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now();

    function draw(now) {
      const t = (now - t0) / 1000;
      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;

      if (opts.ambient) {
        const spin = reduce ? 0 : Math.sin(t * 0.35) * 0.28;
        root.rotation.y = spin + pointer.x * 0.26;
        root.rotation.x = Math.sin(t * 0.22) * 0.08 - pointer.y * 0.18;
        r1.rotation.z = reduce ? 0 : t * 0.11;
        r2.rotation.z = reduce ? 0 : -t * 0.07;
      } else {
        const baseY = reduce ? 0 : t * 0.55;
        root.rotation.y = Math.sin(baseY) * 0.42 + pointer.x * 0.35;
        root.rotation.x = Math.cos(t * 0.4) * 0.12 - pointer.y * 0.22;
        r1.rotation.z = reduce ? 0 : t * 0.32;
        r2.rotation.z = reduce ? 0 : -t * 0.19;
      }
      glint.position.x = pointer.x * 3.5;
      glint.position.y = pointer.y * 2.5 + 1.0;

      renderer.render(scene, camera);
      if (!reduce) requestAnimationFrame(draw);
    }
    canvas.classList.add("ready");
    requestAnimationFrame(draw);
  }

  function init() {
    if (!window.THREE) return;
    const bg = document.getElementById("logo3dBg");
    if (bg) mountCanvas(bg, { ambient: true });
    document.querySelectorAll("canvas.logo3d-badge").forEach(c => mountCanvas(c, { ambient: false }));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
