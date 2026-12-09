/* Point d'entrée du paquet Three.js réduit utilisé par le flacon 3D de l'intro et la scène 3D du hero.
   Seules ces classes sont gardées (tree-shaking). Résultat : assets/vendor/three-aura.min.js,
   script classique (pas de module) qui expose window.AURA_THREE.
   Reconstruire : voir tools/build-three.mjs. */
export {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh,
  BoxGeometry, CylinderGeometry, PlaneGeometry, Vector3, Vector2,
  LatheGeometry, OctahedronGeometry, IcosahedronGeometry, SphereGeometry, CircleGeometry,
  TorusGeometry, TubeGeometry, CatmullRomCurve3, BufferGeometry, Float32BufferAttribute,
  Points, PointsMaterial, AdditiveBlending, EquirectangularReflectionMapping,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial,
  CanvasTexture, Color, PMREMGenerator, DirectionalLight, AmbientLight,
  SRGBColorSpace, ACESFilmicToneMapping, DoubleSide, MathUtils
} from 'three';
export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
