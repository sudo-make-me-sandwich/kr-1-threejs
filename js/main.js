// Контрольная работа. Лаб. 1: сетка рельефа и текстурные координаты.
// Лаб. 2: сфера неба и обновление анимации через THREE.Clock.
var N = 129, size = 256, step = size / (N - 1);
var scene = new THREE.Scene();
var camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 1, 2000);
var renderer = new THREE.WebGLRenderer({ antialias: true });
var loader = new THREE.TextureLoader();
var manager = THREE.DefaultLoadingManager;
manager.addHandler(/\.dds$/i, new THREE.DDSLoader());
// Совместимость MTLLoader из комплекта с менеджером загрузки Three.js r124.
THREE.Loader.Handlers = {
    get: function (url) { return manager.getHandler(url); }
};
document.getElementById('container').appendChild(renderer.domElement);
var canvas = renderer.domElement;
camera.position.set(210, 190, 290);
camera.lookAt(new THREE.Vector3(0, 9, 0));
scene.add(new THREE.HemisphereLight(0xe9f2ff, 0x666247, 0.91));
var sunlight = new THREE.DirectionalLight(0xfff1d8, 0.77);
sunlight.position.set(-80, 130, 65);
scene.add(sunlight);

// Текстурированная сфера по аналогии с addSky() из лабораторной №2.
function addSky() {
    var geometry = new THREE.SphereGeometry(660, 32, 32);
    var material = new THREE.MeshBasicMaterial({
        map: loader.load('pics/starmap.jpg'), side: THREE.BackSide
    });
    scene.add(new THREE.Mesh(geometry, material));
}

function addGrid() {
    var geometry = new THREE.Geometry();
    for (var z = 0; z < N; z++) {
        for (var x = 0; x < N; x++) {
            geometry.vertices.push(new THREE.Vector3(x * step - size / 2, 0, z * step - size / 2));
        }
    }
    for (var z = 0; z < N - 1; z++) {
        for (var x = 0; x < N - 1; x++) {
            var a = x + z * N;
            geometry.faces.push(new THREE.Face3(a, a + N + 1, a + 1));
            geometry.faces.push(new THREE.Face3(a, a + N, a + N + 1));
        }
    }
    // Текстурные координаты задаются в порядке вершин каждой грани.
    geometry.faces.forEach(function (face) {
        var uv = [face.a, face.b, face.c].map(function (index) {
            var vertex = geometry.vertices[index];
            return new THREE.Vector2((vertex.x + size / 2) / size, (vertex.z + size / 2) / size);
        });
        geometry.faceVertexUvs[0].push(uv);
    });
    var tex = loader.load('pics/grasstile.jpg');
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    geometry.computeFaceNormals();
    geometry.computeVertexNormals();
    var mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
    scene.add(mesh);
    return mesh;
}
addSky();
var ground = addGrid();

// экранные координаты курсора мыши
var mouse = { x: 0, y: 0 };
// массив для объектов, проверяемых на пересечение с курсором
var targetList = [];
var clock = new THREE.Clock();
var mixer = new THREE.AnimationMixer(scene);
var catalog = {
    'Дом': { path: 'models/Дом/', obj: 'Cyprys_House.obj', mtl: 'Cyprys_House.mtl', size: 38 },
    'Дерево': { path: 'models/Деревья/Дерево/', obj: 'Tree.obj', mtl: 'Tree.mtl', size: 25 },
    'Ограда': { path: 'models/Ограда/', obj: 'grade.obj', mtl: 'grade.mtl', size: 30 },
    'Куст': { path: 'models/Куст/', obj: 'Bush1.obj', mtl: 'Bush1.mtl', size: 12 },
    'Попугай': { path: 'models/Животные/Parrot.glb', size: 19, lift: 12 }
};
var modelCache = {};
var selected = null, drag = null, painting = 0;
var lastStamp = null, nextSpawn = 0;
var brushPoint = new THREE.Vector3();
var circleMaterial = new THREE.LineBasicMaterial({ color: 0xffdf53, depthTest: false });
var circleGeometry = new THREE.CircleGeometry(1, 48);
// Удаление центральной вершины.
circleGeometry.vertices.shift();
circleGeometry.rotateX(-Math.PI / 2);
var circle = new THREE.Line(circleGeometry, circleMaterial);
circle.frustumCulled = false;
circle.renderOrder = 2;
circle.visible = false;
scene.add(circle);

function note(text) { document.getElementById('status').textContent = text; }

function loadModel(path, objName, mtlName) {
    return new Promise(function (resolve, reject) {
        var mtlLoader = new THREE.MTLLoader();
        mtlLoader.setPath(path);
        // функция загрузки материала
        mtlLoader.load(mtlName, function (materials) {
            try {
                materials.preload();
                var objLoader = new THREE.OBJLoader();
                objLoader.setMaterials(materials);
                objLoader.setPath(path);
                // функция загрузки модели
                objLoader.load(objName, function (object) {
                    resolve({ object: object, animations: [] });
                }, undefined, reject);
            } catch (error) { reject(error); }
        }, undefined, reject);
    });
}
function loadAnimatedModel(path) {
    return new Promise(function (resolve, reject) {
        var loader = new THREE.GLTFLoader();
        loader.load(path, function (gltf) {
            resolve({ object: gltf.scene, animations: gltf.animations });
        }, undefined, reject);
    });
}
function getModel(name) {
    var entry = catalog[name];
    if (!modelCache[name]) {
        var loading = entry.obj ? loadModel(entry.path, entry.obj, entry.mtl) : loadAnimatedModel(entry.path);
        modelCache[name] = loading.catch(function (error) {
            delete modelCache[name];
            throw error;
        });
    }
    return modelCache[name];
}

function terrainHeight(x, z) {
    var xx = THREE.MathUtils.clamp((x + size / 2) / step, 0, N - 1);
    var zz = THREE.MathUtils.clamp((z + size / 2) / step, 0, N - 1);
    var i = Math.min(N - 2, Math.floor(xx));
    var j = Math.min(N - 2, Math.floor(zz));
    var u = xx - i, v = zz - j;
    var a = i + j * N, vertices = ground.geometry.vertices;
    var h0 = vertices[a].y, h1 = vertices[a + 1].y;
    var h2 = vertices[a + N].y, h3 = vertices[a + N + 1].y;
    return u >= v ? (1 - u) * h0 + (u - v) * h1 + v * h3
        : (1 - v) * h0 + (v - u) * h2 + u * h3;
}

function putOnGround(object, x, z) {
    var margin = 1;
    x = THREE.MathUtils.clamp(x, -size / 2 + margin, size / 2 - margin);
    z = THREE.MathUtils.clamp(z, -size / 2 + margin, size / 2 - margin);
    object.position.set(x, terrainHeight(x, z) + object.userData.lift, z);
}

function addObject(name) {
    var entry = catalog[name];
    note('Загрузка: ' + name + '…');
    return getModel(name).then(function (asset) {
        var model = asset.object.clone(true);
        var box = new THREE.Box3().setFromObject(model);
        var extent = box.getSize(new THREE.Vector3());
        var baseScale = entry.size / Math.max(extent.x, extent.y, extent.z, 0.001);
        var group = new THREE.Group();
        model.scale.multiplyScalar(baseScale);
        var center = box.getCenter(new THREE.Vector3());
        model.position.x -= center.x * baseScale;
        model.position.y -= box.min.y * baseScale;
        model.position.z -= center.z * baseScale;
        group.add(model);
        group.userData.name = name;
        group.userData.lift = entry.lift || 0;
        scene.add(group);
        targetList.push(group);
        var slot = nextSpawn++ % 12;
        putOnGround(group, -42 + (slot % 4) * 28, 15 - Math.floor(slot / 4) * 27);
        if (asset.animations.length) {
            // Обновление клипа через AnimationMixer в animate().
            group.userData.animationRoot = model;
            group.userData.action = mixer.clipAction(asset.animations[0], model).play();
        }
        selectObject(group);
        return group;
    }).catch(function (error) {
        note('Не удалось загрузить модель: ' + name + '.');
        console.error(error);
        return null;
    });
}

var selectionBox = new THREE.BoxHelper(ground, 0xffd75a);
selectionBox.visible = false;
scene.add(selectionBox);
function selectObject(object) {
    selected = object;
    selectionBox.visible = !!object && !params.brush;
    if (object) {
        params.sx = object.scale.x; params.sy = object.scale.y; params.sz = object.scale.z;
        params.angle = Math.round(THREE.MathUtils.radToDeg(object.rotation.y));
        selectionBox.setFromObject(object);
    } else {
        params.sx = params.sy = params.sz = 1; params.angle = 0;
    }
    note(object ? 'Выбран объект: ' + object.userData.name : 'Объект не выбран.');
}

function deleteObject() {
    if (!selected) { note('Сначала выберите объект.'); return false; }
    var intersectedObject = selected;
    // поиск индекса элемента intersectedObject в массиве targetList
    var index = targetList.indexOf(intersectedObject);
    // если такой индекс существует, удаляем один элемент из массива
    if (index !== -1) targetList.splice(index, 1);
    if (intersectedObject.userData.action) {
        intersectedObject.userData.action.stop();
        mixer.uncacheRoot(intersectedObject.userData.animationRoot);
    }
    // удаление из сцены объекта, на который ссылается intersectedObject
    scene.remove(intersectedObject);
    drag = null;
    selectObject(null);
    note('Объект удалён: ' + intersectedObject.userData.name);
    return true;
}

var radius = 14;
// объект с переменными, ассоциированными с интерфейсом
var params = {
    brush: false, model: 'Дом', sx: 1, sy: 1, sz: 1, angle: 0, radius: radius,
    add: function () { return addObject(params.model); },
    remove: deleteObject
};
// Органы управления dat.GUI по схеме из методических указаний.
// объект интерфейса и его ширина
var gui = new dat.GUI();
gui.width = 248;
gui.add(params, 'brush').name('Режим кисти').listen().onChange(setBrushMode);
gui.add(params, 'model', Object.keys(catalog)).name('Модель');
gui.add(params, 'add').name('Добавить объект');
gui.add(params, 'remove').name('Удалить выбранный');
// создание вкладки
var folder1 = gui.addFolder('Масштаб выбранного');
// ассоциирование переменных, отвечающих за масштабирование
var meshSX = folder1.add(params, 'sx').min(0.25).max(3).step(0.05).listen().name('По X');
var meshSY = folder1.add(params, 'sy').min(0.25).max(3).step(0.05).listen().name('По Y');
var meshSZ = folder1.add(params, 'sz').min(0.25).max(3).step(0.05).listen().name('По Z');
// описание действий при изменении ассоциированных значений
meshSX.onChange(function (value) { if (selected) selected.scale.x = value; });
meshSY.onChange(function (value) { if (selected) selected.scale.y = value; });
meshSZ.onChange(function (value) { if (selected) selected.scale.z = value; });
// при запуске программы папка будет открыта
folder1.open();
gui.add(params, 'angle', -180, 180, 1).listen().name('Поворот Y, °')
    .onChange(function (value) { if (selected) selected.rotation.y = THREE.MathUtils.degToRad(value); });
gui.add(params, 'radius', 4, 45, 1).listen().name('Радиус кисти').onChange(setRadius);
gui.open();

function setBrushMode(value) {
    params.brush = value;
    painting = 0; drag = null; circle.visible = false;
    selectionBox.visible = !!selected && !value;
    canvas.style.cursor = value ? 'crosshair' : 'default';
    document.getElementById('help').textContent = value
        ? 'Кисть: ЛКМ поднимает, ПКМ опускает. Колесо меняет радиус.'
        : 'Выбор: ЛКМ выделяет и перемещает объект.';
    note(value ? 'Радиус кисти: ' + radius : selected ? 'Выбран объект: ' + selected.userData.name : 'Сцена готова.');
}
function setRadius(value) {
    radius = params.radius = THREE.MathUtils.clamp(Math.round(value), 4, 45);
    if (circle.visible) updateCircle(brushPoint);
    if (params.brush) note('Радиус кисти: ' + radius);
}

function getRay(event) {
    var area = canvas.getBoundingClientRect();
    // получение экранных координат курсора мыши и приведение их к диапазону от −1 до 1
    mouse.x = ((event.clientX - area.left) / area.width) * 2 - 1;
    mouse.y = -((event.clientY - area.top) / area.height) * 2 + 1;
    // создание луча, исходящего из позиции камеры и проходящего сквозь позицию курсора
    var vector = new THREE.Vector3(mouse.x, mouse.y, 1);
    vector.unproject(camera);
    return new THREE.Raycaster(camera.position, vector.sub(camera.position).normalize());
}
function groundContact(ray) {
    // массив пересечений луча с ландшафтом
    var intersects = ray.intersectObjects([ground]);
    return intersects.length ? intersects[0].point : null;
}
function pick(ray) {
    var intersects = ray.intersectObjects(targetList, true);
    if (!intersects.length) return null;
    var object = intersects[0].object;
    while (object && targetList.indexOf(object) === -1) object = object.parent;
    return object;
}
function updateCircle(point) {
    brushPoint.copy(point);
    var vertices = circle.geometry.vertices;
    for (var i = 0; i < vertices.length; i++) {
        var angle = 2 * Math.PI * i / (vertices.length - 1);
        var x = point.x + radius * Math.cos(angle);
        var z = point.z + radius * Math.sin(angle);
        vertices[i].set(x, terrainHeight(x, z) + 0.55, z);
    }
    circle.geometry.verticesNeedUpdate = true;
    circle.visible = true;
}
function sculpt(point, sign) {
    var geometry = ground.geometry;
    for (var i = 0; i < geometry.vertices.length; i++) {
        var vertex = geometry.vertices[i];
        var dx = vertex.x - point.x, dz = vertex.z - point.z;
        var d2 = dx * dx + dz * dz;
        if (d2 < radius * radius) {
            var weight = Math.sqrt(radius * radius - d2) / radius;
            vertex.y = THREE.MathUtils.clamp(vertex.y + sign * 2.4 * weight, -24, 36);
        }
    }
    geometry.computeFaceNormals();
    geometry.computeVertexNormals(); // пересчёт нормалей
    geometry.verticesNeedUpdate = true; // обновление вершин
    geometry.normalsNeedUpdate = true; // обновление нормалей
    geometry.computeBoundingSphere();
    targetList.forEach(function (object) {
        putOnGround(object, object.position.x, object.position.z);
    });
    updateCircle(point);
}
function onDocumentMouseDown(event) {
    if (event.button !== 0 && event.button !== 2) return;
    var ray = getRay(event);
    var point = groundContact(ray);
    if (params.brush) {
        painting = event.button === 2 ? -1 : 1;
        if (point) { sculpt(point, painting); lastStamp = point.clone(); }
    } else if (event.button === 0) {
        selectObject(pick(ray));
        if (selected && point) {
            drag = { x: selected.position.x - point.x, z: selected.position.z - point.z };
        }
    }
}
function onDocumentMouseMove(event) {
    var ray = getRay(event);
    var point = groundContact(ray);
    if (params.brush) {
        if (!point) { circle.visible = false; return; }
        updateCircle(point);
        if (painting && (!lastStamp || Math.hypot(point.x - lastStamp.x, point.z - lastStamp.z) >= Math.max(1.5, radius / 5))) {
            sculpt(point, painting);
            lastStamp = point.clone();
        }
    } else if (selected && drag && point) {
        putOnGround(selected, point.x + drag.x, point.z + drag.z);
    }
}
function onDocumentMouseUp() { painting = 0; drag = null; lastStamp = null; }
function onDocumentMouseScroll(event) {
    if (!params.brush) return;
    event.preventDefault();
    if (event.deltaY !== 0) setRadius(radius + (event.deltaY < 0 ? 2 : -2));
}
canvas.addEventListener('mousedown', onDocumentMouseDown, false);
canvas.addEventListener('mousemove', onDocumentMouseMove, false);
window.addEventListener('mouseup', onDocumentMouseUp, false);
window.addEventListener('blur', onDocumentMouseUp, false);
canvas.addEventListener('mouseleave', function () { circle.visible = false; }, false);
canvas.addEventListener('wheel', onDocumentMouseScroll, { passive: false });
canvas.addEventListener('contextmenu', function (event) { event.preventDefault(); }, false);

function onWindowResize() {
    camera.aspect = innerWidth / innerHeight;
    camera.zoom = Math.min(1, camera.aspect / 1.3);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(innerWidth, innerHeight);
}
window.addEventListener('resize', onWindowResize, false);
onWindowResize();
function animate() {
    requestAnimationFrame(animate);
    var delta = clock.getDelta();
    // воспроизведение анимаций (в функции animate)
    mixer.update(delta);
    if (selectionBox.visible) selectionBox.update();
    renderer.render(scene, camera);
}
animate();
