const $ = (id) => document.getElementById(id),
  v = $("v"),
  ctx = (id) => $(id).getContext("2d"),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (x) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[x],
    ),
  fmt = (t) => {
    let n = Math.floor(Math.max(0, t || 0));
    return (
      String(Math.floor(n / 60)).padStart(2, "0") +
      ":" +
      String(n % 60).padStart(2, "0")
    );
  },
  clock = (t) =>
    fmt(t) + "." + String(Math.floor(t * 1000) % 1000).padStart(3, "0");
const pages = [
    "比赛总览",
    "视频复盘",
    "击球分析",
    "落点分析",
    "球员分析",
    "数据统计",
    "精彩集锦",
    "历史项目",
    "球速分析",
  ],
  colors = ["#53baff", "#90ddff", "#ff943d", "#ffcc88"],
  types = [
    "正手",
    "反手",
    "发球",
    "接发球",
    "高压",
    "截击",
    "挑高球",
    "切削球",
    "放短球",
    "未知",
  ],
  modes = {
    full: "全场动态轨迹",
    speed: "全场轨迹 ＋ 球速估算",
    fastest: "球速精选 · 最快十拍",
    compact: "精简回合",
    best: "精彩集锦",
    player: "个人高光",
    follow: "跟随近景",
    filter: "筛选片段",
  };
let P = [],
  p,
  d,
  ts,
  ball,
  tr,
  audio,
  geom,
  tab = 1,
  focus = -1,
  shot,
  rally,
  selected,
  queue = [],
  seq = 0,
  locking = false,
  manual = null,
  drag = -1,
  anchors,
  zoom = null,
  flags = [true, true, true, true, true, false, false, true],
  oldKey = "",
  filters = {},
  lastT = 0,
  playEnd = null,
  historyJob = false;
const url = (file) => "/api/" + p.id + "/" + file,
  api = async (path, obj) => {
    let r = await fetch(
      path,
      obj === undefined
        ? {}
        : {
            method: "POST",
            headers: { "X-Rally": "local", "Content-Type": "application/json" },
            body: JSON.stringify(obj),
          },
    );
    if (!r.ok)
      throw Error(
        r.status === 409 ? "任务进行中，请稍后再试" : "请求失败 " + r.status,
      );
    return r.json();
  };
function notify(s) {
  $("toast").textContent = s;
  $("toast").hidden = false;
  clearTimeout(notify.t);
  notify.t = setTimeout(() => ($("toast").hidden = true), 3400);
}
window.addEventListener("unhandledrejection", (e) => notify(e.reason.message));
function modal(title, html) {
  $("dialog").innerHTML = "<h2>" + esc(title) + "</h2>" + html;
  if (!$("dlg").open) $("dlg").showModal();
}
function closeDlg() {
  $("dlg").close();
}
const btn = (lab, fn, cls = "") =>
    '<button class="' + cls + '" onclick="' + fn + '">' + lab + "</button>",
  opt = (a, chosen) =>
    a
      .map(
        (s, i) =>
          '<option value="' +
          i +
          '" ' +
          (i == chosen ? "selected" : "") +
          ">" +
          esc(s) +
          "</option>",
      )
      .join(""),
  dot = (i) => '<i class="dot" style="background:' + colors[i] + '"></i>',
  num = (a, n = 1) => Number(a.toFixed(n));
function lb(a, x, get = (z) => z) {
  let l = 0,
    r = a.length;
  while (l < r) {
    let m = (l + r) >> 1;
    if (get(a[m]) < x) l = m + 1;
    else r = m;
  }
  return l;
}
const frame = (t) =>
    Math.max(0, Math.min(ts.length - 1, lb(ts, t + 0.00001) - 1)),
  find = (a, t) => {
    let o = a[lb(a, t + 0.00001, (z) => z.start ?? z.time) - 1];
    return o && o.end > t ? o : null;
  };
function position(k, t) {
  let a = tr[k],
    i = lb(a, t, (z) => ts[z[0]]),
    r = a[i],
    l = a[i - 1];
  if (r && l && ts[r[0]] - ts[l[0]] < 0.61) {
    let f = (t - ts[l[0]]) / (ts[r[0]] - ts[l[0]]);
    return l.map((x, i) => x + f * (r[i] - x));
  }
  return [l, r].find((z) => z && Math.abs(t - ts[z[0]]) < 0.18);
}
function names() {
  return d.names
    .map((n, i) => '<option value="' + i + '">' + esc(n) + "</option>")
    .join("");
}
async function refresh() {
  P = await api("/api");
  $("project").innerHTML = P.map(
    (x) => '<option value="' + x.id + '">' + esc(x.meta.name) + "</option>",
  ).join("");
  if (p) {
    p = P.find((x) => x.id === p.id);
    $("project").value = p.id;
    progress();
  }
}
async function load(id, keep = false) {
  v.pause();
  queue = [];
  zoom = manual = selected = null;
  oldKey = "";
  playEnd = null;
  p = P.find((x) => x.id === id) || P[0];
  if (!p) {
    d = null;
    page(7);
    importDlg();
    return;
  }
  localStorage.setItem("rally-project", p.id);
  $("project").value = p.id;
  progress();
  historyJob = !!p.job?.running;
  if (!p.ready) {
    d = null;
    v.removeAttribute("src");
    page(7);
    return;
  }
  let time = keep ? v.currentTime : 0;
  [d, ts, ball, tr, audio, geom] = await Promise.all(
    ["match", "pts", "ball", "positions", "audio", "geometry"].map((s) =>
      api(url(s + ".json")),
    ),
  );
  if (!keep) {
    focus = -1;
    filters = {};
    $("speed").value = "1";
    $("loop").value = "跳过空档";
    v.src = url("play.mp4");
    v.load();
  }
  $("seek").max = p.meta.duration;
  $("focus").innerHTML =
    '<option value="-1">全场 · 所有球员</option>' + names();
  $("focus").value = focus;
  page(keep ? tab : 1);
  rallyButtons();
  resize();
  seek(time || Math.max(0, (d.shots[0]?.time || 0) - 0.3));
  draw();
}
$("project").onchange = (e) => load(e.target.value);
function page(i) {
  if (!d) i = 7;
  tab = i;
  $("nav").innerHTML = [0, 1, 2, 8, 3, 4, 5, 6, 7]
    .map((n) => btn(pages[n], "page(" + n + ")", i === n ? "on" : ""))
    .join("");
  $("review").hidden = i !== 1;
  $("detail").hidden = i === 1;
  $("heading").textContent = pages[i];
  $("filters").hidden = i === 7 || i === 0;
  $("queue").hidden = $("savefilter").hidden = i === 7 || i === 0;
  if (i === 1) {
    $("focus").value = focus;
    oldKey = "";
    requestAnimationFrame(() => {
      resize();
      draw();
    });
  } else {
    v.pause();
    if (d) filterUI();
    panels();
  }
}
function progress() {
  let j = p.job;
  $("state").textContent = j?.running
    ? j.paused
      ? "已暂停"
      : j.label
    : p.ready
      ? "● 复盘就绪"
      : "待分析";
  $("progress").hidden = !j?.running && !j?.error;
  if (j?.running) {
    historyJob = true;
    $("progress").innerHTML =
      '<div class="row"><progress max="1" value="' +
      j.progress +
      '"></progress>' +
      esc(j.label) +
      " " +
      num(100 * j.progress) +
      "% " +
      btn(j.paused ? "继续" : "暂停", "pauseJob()") +
      "</div>";
  }
  if (j?.error) $("progress").textContent = j.error;
}
async function run(mode = "analyze") {
  let ids = d ? filtered().map((z) => z.id) : [];
  if (mode === "filter" && !ids.length) return notify("当前没有可导出的击球");
  p = await api(url("run"), { mode, ids, player: Math.max(0, focus) });
  closeDlg();
  historyJob = true;
  progress();
}
async function pauseJob() {
  p = await api(url("pause"), {});
  progress();
}
setInterval(async () => {
  if (!p || !historyJob) return;
  await refresh();
  if (!p.job?.running) {
    historyJob = false;
    if (p.job?.error) return;
    if (p.job?.file) {
      notify("已导出 " + p.job.file);
      exportsDlg();
    } else if (p.ready) await load(p.id);
  }
}, 1000);
function importDlg() {
  modal(
    "导入本地视频",
    '<div class="drop" onclick="$(\'file\').click()">＋ 选择文件或拖放至此<br><small>MP4 · MOV · M4V · MKV · WEBM</small></div><p class="dim">文件复制到本机项目，原视频保留不变。</p><progress id="upload" hidden max="1"></progress>',
  );
}
$("open").onclick = importDlg;
$("file").onchange = (e) => upload(e.target.files[0]);
document.ondragover = (e) => {
  e.preventDefault();
  document.body.classList.add("drag");
};
document.ondragleave = (e) => {
  if (!e.relatedTarget) document.body.classList.remove("drag");
};
document.ondrop = (e) => {
  e.preventDefault();
  document.body.classList.remove("drag");
  upload(e.dataTransfer.files[0]);
};
function upload(file) {
  if (!file) return;
  importDlg();
  $("upload").hidden = false;
  let x = new XMLHttpRequest();
  x.open("POST", "/import?name=" + encodeURIComponent(file.name));
  x.setRequestHeader("X-Rally", "local");
  x.upload.onprogress = (e) => {
    if ($("upload")) $("upload").value = e.loaded / e.total;
  };
  x.onload = async () => {
    if (x.status !== 200)
      return modal("导入失败", "请检查视频格式与可用磁盘空间。");
    await refresh();
    await load(JSON.parse(x.responseText).id);
    let m = p.meta;
    modal(
      m.name,
      "<p>" +
        m.width +
        " × " +
        m.height +
        "　" +
        fmt(m.duration) +
        "　" +
        m.codec +
        "　" +
        (m.sample || "无音频") +
        "</p>" +
        btn("开始分析", "run()", "main"),
    );
    $("file").value = "";
  };
  x.send(file);
}
function exportsDlg() {
  if (!d) return notify("请先完成分析");
  modal(
    "导出与下载",
    "<p>当前个人版本 · " +
      esc(d.names[Math.max(0, focus)]) +
      "</p>" +
      Object.entries(modes)
        .map(([k, s]) => {
          let f =
              k +
              (["player", "follow"].includes(k) ? Math.max(focus, 0) : "") +
              ".mp4",
            z = p.files[f];
          return (
            '<div class="row item">' +
            s +
            '<div class="sp"></div>' +
            (z
              ? '<a download href="' +
                url(f) +
                '">' +
                (z.stale ? "旧版 " : "") +
                num(z.size / 1048576) +
                " MB ↓</a>"
              : "") +
            btn(z ? "重新导出" : "导出", "run('" + k + "')") +
            "</div>"
          );
        })
        .join("") +
      '<p><a download href="' +
      url("match.json") +
      '">逐拍 JSON ↓</a>　<a download href="' +
      url("stats.csv") +
      '">统计 CSV ↓</a>　<a download href="' +
      url("speeds.csv") +
      '">逐拍球速 CSV ↓</a></p><small>修改后请重新导出旧版。精简与集锦保留原声和正常速度。</small>',
  );
}
$("export").onclick = async () => {
  await refresh();
  exportsDlg();
};
function seek(t) {
  v.currentTime = Math.max(0, Math.min(t, p.meta.duration - 0.005));
  lastT = v.currentTime;
  draw(lastT);
}
function play() {
  v.play().catch(() => {});
}
function single(z, autoplay = true) {
  resetManual();
  page(1);
  queue = [];
  selected = z;
  zoom = null;
  $("zoom").textContent = "放大";
  playEnd = z.end;
  seek(z.time - (autoplay ? 0.43 : 0));
  if (autoplay) play();
  else v.pause();
}
function go(id) {
  single(d.shots.find((z) => z.id === id));
}
function rr(id) {
  resetManual();
  let r = d.rallies.find((x) => x.id === id);
  page(1);
  selected = null;
  queue = [];
  zoom = null;
  playEnd = r.end;
  seek(r.start);
  play();
}
function sequence(rows) {
  if (!rows.length) return notify("没有符合条件的片段");
  page(1);
  $("loop").value = "全片";
  playEnd = null;
  queue = rows;
  seq = 0;
  seek(rows[0].start);
  play();
}
function playFiltered() {
  let a = [];
  for (let z of filtered()) {
    let b = a.at(-1);
    if (b && b.end >= z.time - 0.4) b.end = z.end;
    else a.push({ start: Math.max(0, z.time - 0.45), end: z.end });
  }
  sequence(a);
}
$("queue").onclick = playFiltered;
$("savefilter").onclick = () => run("filter");
$("play").onclick = () => {
  if (v.paused) {
    if (playEnd && v.currentTime >= playEnd - 0.03) playEnd = null;
    play();
  } else v.pause();
};
v.onplay = () => ($("play").textContent = "Ⅱ");
v.onpause = () => ($("play").textContent = "▶");
$("mute").onclick = () => {
  v.muted = !v.muted;
  $("mute").textContent = v.muted ? "静音" : "原声";
};
$("speed").onchange = (e) => (v.playbackRate = +e.target.value);
$("loop").onchange = () => {
  queue = [];
  playEnd = null;
  selected = shot || selected;
};
$("fs").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : $("player").requestFullscreen();
function scrub(t) {
  if (zoom) resetManual();
  queue = [];
  playEnd = null;
  selected = null;
  seek(t);
}
$("seek").oninput = (e) => scrub(+e.target.value);
$("timeline").onclick = (e) =>
  scrub((e.offsetX / e.target.clientWidth) * p.meta.duration);
function step(i) {
  v.pause();
  let j = frame(v.currentTime);
  seek(ts[Math.max(0, Math.min(ts.length - 1, j + i))] + 0.0003);
}
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
document.onkeydown = (e) => {
  if (
    tab !== 1 ||
    $("dlg").open ||
    ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)
  )
    return;
  if (e.key === " ") {
    e.preventDefault();
    $("play").click();
  }
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
  if (e.key === "Escape") resetManual();
};
function tick(t) {
  if (tab !== 1 || !d || v.paused) return;
  let loop = $("loop").value,
    cur = queue[seq];
  if (cur && t >= cur.end) {
    if (++seq >= queue.length) {
      queue = [];
      v.pause();
    } else seek(queue[seq].start);
    return;
  }
  if (loop === "跳过空档" && d.rallies.length) {
    if (v.seeking) return;
    // The first decoded frame can precede the seek target. Use the playhead
    // for gap detection so that frame cannot trigger the same seek again.
    const now = v.currentTime;
    const r = find(d.rallies, now) ?? d.rallies.find((r) => r.start > now);
    if (!r) {
      v.pause();
      return;
    }
    if (r.start - now > 0.001) {
      seek(r.start);
      return;
    }
    t = Math.max(t, r.start);
  }
  if (loop === "单拍循环" && selected && t >= selected.end) {
    seek(selected.time - 0.1);
    return;
  }
  if (loop === "回合循环" && rally && t >= rally.end) {
    seek(rally.start);
    return;
  }
  if (loop === "全片" && playEnd && t >= playEnd) {
    v.pause();
    playEnd = null;
    return;
  }
  draw(t);
}
function nextFrame() {
  if (v.requestVideoFrameCallback)
    v.requestVideoFrameCallback((_, m) => {
      tick(m.mediaTime);
      nextFrame();
    });
  else
    requestAnimationFrame(() => {
      tick(v.currentTime);
      nextFrame();
    });
}
nextFrame();
v.onseeked = () => draw();
v.onloadedmetadata = () => {
  resize();
  draw();
};
function resize() {
  if (!p || !d || tab !== 1) return;
  let c = $("overlay"),
    m = p.meta,
    f = Math.min(v.clientWidth / m.w, v.clientHeight / m.h);
  c.width = m.w;
  c.height = m.h;
  c.style.width = m.w * f + "px";
  c.style.height = m.h * f + "px";
  let a = $("timeline");
  a.width = a.clientWidth * 2;
  a.height = a.clientHeight * 2;
}
new ResizeObserver(() => {
  resize();
  draw();
}).observe(v);
function rallyButtons() {
  $("rallies").innerHTML = d.rallies
    .map(
      (r) =>
        '<button id="' +
        r.id +
        '" onclick="rr(\'' +
        r.id +
        "')\">" +
        String(r.number).padStart(2, "0") +
        "　" +
        r.count +
        " 拍<small>" +
        fmt(r.start) +
        " – " +
        fmt(r.end) +
        "</small></button>",
    )
    .join("");
}
$("focus").onchange = (e) => {
  focus = +e.target.value;
  oldKey = "";
  draw();
};
function item(z, detail = false) {
  return (
    '<button style="opacity:' +
    (focus >= 0 && focus !== z.player ? 0.65 : 1) +
    '" class="' +
    (detail ? "item" : "shot") +
    (shot?.id === z.id ? " on" : "") +
    '" data-id="' +
    z.id +
    '" onclick="go(\'' +
    z.id +
    "')\"><small>" +
    fmt(z.time) +
    "</small>" +
    dot(z.player) +
    esc(d.names[z.player]) +
    '<span class="sp">' +
    esc(z.tags.join(" · ")) +
    "</span>" +
    (z.speed != null
      ? '<span class="vChip">≈ ' + z.speed + (detail ? " km/h" : "") + "</span>"
      : detail
        ? "<small>球速未知</small>"
        : "") +
    (detail
      ? "<small>" +
        z.direction +
        " · " +
        z.depth +
        " · " +
        z.result +
        "</small>"
      : "") +
    "<small>" +
    (z.source === "人工修正" ? "已改" : z.confidence) +
    "</small></button>"
  );
}

function line(c, a, b, color, w = 2) {
  c.beginPath();
  c.moveTo(...a);
  c.lineTo(...b);
  c.strokeStyle = color;
  c.lineWidth = w;
  c.stroke();
}
function circle(c, x, y, r, color, stroke = 0) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  if (stroke) {
    c.lineWidth = stroke;
    c.strokeStyle = color;
    c.stroke();
  } else {
    c.fillStyle = color;
    c.fill();
  }
}
function court(id, rows, t = null, heat = false, points = null) {
  let el = $(id),
    c = ctx(id),
    w = el.width,
    h = el.height,
    s = Math.min(w / 14, h / 27),
    gx = (x) => w / 2 + (x - 5.485) * s,
    gy = (y) => h / 2 + (y - 11.885) * s,
    xy = (x, y) => [gx(x), gy(y)];
  c.clearRect(0, 0, w, h);
  c.fillStyle = "#0c2b35";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#115267";
  c.fillRect(gx(0), gy(0), 10.97 * s, 23.77 * s);
  c.fillStyle = "#13617b";
  c.fillRect(gx(1.37), gy(5.485), 8.23 * s, 12.8 * s);
  for (let x of [0, 1.37, 5.485, 9.6, 10.97])
    line(
      c,
      xy(x, x === 5.485 ? 5.485 : 0),
      xy(x, x === 5.485 ? 18.285 : 23.77),
      "#d7f3f5",
      3,
    );
  for (let y of [0, 5.485, 11.885, 18.285, 23.77]) {
    let x = y === 11.885 ? -0.55 : y === 0 || y === 23.77 ? 0 : 1.37;
    line(c, xy(x, y), xy(10.97 - x, y), "#e5f6f6", y === 11.885 ? 6 : 3);
  }
  let targets = [];
  function point(x, y, k, z, rad = 10) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    let [u, v] = xy(x, y);
    if (u < 0 || u > w || v < 0 || v > h) return;
    targets.push([u, v, z]);
    if (heat) {
      let g = c.createRadialGradient(u, v, 0, u, v, 45);
      g.addColorStop(0, points ? "#ffea5724" : "#ffed6388");
      g.addColorStop(1, "#ff7d3300");
      circle(c, u, v, 45, g);
    } else {
      circle(c, u, v, rad + 2, "#071824");
      circle(c, u, v, rad, colors[k]);
      if (z === shot) circle(c, u, v, rad + 6, "#edff61", 4);
    }
  }
  if (points) {
    for (let a of points) point(a[5], a[6], a[7], { seek: ts[a[0]] });
  } else
    for (let z of rows) {
      let b = z.bounce;
      if (!b?.court || (t !== null && b.time > t)) continue;
      if (t !== null && z.position && z.direction !== "未知") {
        c.setLineDash([10, 9]);
        line(c, xy(...z.position), xy(...b.court), "#eeff8daa", 3);
        c.setLineDash([]);
      }
      point(...b.court, z.player, z, t === null ? 8 : 11);
    }
  if (t !== null) {
    if (!d.courts.length) {
      c.fillStyle = "white";
      c.font = "26px sans-serif";
      c.fillText("请先标定四角", 125, 280);
    }
    for (let k = 0; k < 4; k++) {
      let r = position(k, t);
      if (!r || r.length < 7) continue;
      if (flags[4]) {
        let a = tr[k],
          i = lb(a, t - 2, (z) => ts[z[0]]);
        for (; i + 1 < a.length && ts[a[i + 1][0]] <= t; i++)
          if (
            ts[a[i + 1][0]] - ts[a[i][0]] < 0.45 &&
            Math.hypot(a[i + 1][5] - a[i][5], a[i + 1][6] - a[i][6]) < 2
          )
            line(
              c,
              xy(...a[i].slice(5)),
              xy(...a[i + 1].slice(5)),
              colors[k] + "b0",
              5,
            );
      }
      let [u, y] = xy(r[5], r[6]);
      circle(c, u, y, 17, colors[k]);
      if (k === focus) circle(c, u, y, 23, "#e5ff53", 4);
      c.fillStyle = "#081722";
      c.font = "bold 21px sans-serif";
      c.textAlign = "center";
      c.fillText("ABCD"[k], u, y + 7);
    }
  }
  el.onclick = (e) => {
    let rect = el.getBoundingClientRect(),
      scale = Math.min(rect.width / w, rect.height / h),
      x = (e.clientX - rect.left - rect.width / 2) / scale + w / 2,
      y = (e.clientY - rect.top - rect.height / 2) / scale + h / 2;
    let dist = (r) => Math.hypot(x - r[0], y - r[1]),
      hit = targets.sort((a, b) => dist(a) - dist(b))[0];
    if (hit && dist(hit) < 38) {
      if (hit[2].seek != null) {
        page(1);
        scrub(hit[2].seek);
      } else single(hit[2]);
    }
  };
  el.targets = targets;
}
function timeline(t) {
  let c = ctx("timeline"),
    { width: w, height: h } = c.canvas,
    sc = w / p.meta.duration;
  c.clearRect(0, 0, w, h);
  c.fillStyle = "#31536c";
  for (let r of d.rallies)
    c.fillRect(r.start * sc, 1, (r.end - r.start) * sc, 16);
  c.fillStyle = "#587b8f";
  for (let x = 0; x < w; x += 4) {
    let k = Math.floor((x / w) * audio.wave.length),
      y = ((audio.wave[k] || 0) / 255) * h * 0.57;
    c.fillRect(x, h * 0.55 - y / 2, 2, y);
  }
  for (let z of d.shots) {
    c.fillStyle = focus < 0 || z.player === focus ? "#dafa5a" : "#627383";
    c.fillRect(sc * z.time, h - 22, 2, 20);
    if (z.bounce) circle(c, sc * z.bounce.time, h - 29, 3, "#ffae64");
  }
  line(c, [t * sc, 0], [t * sc, h], "white", 3);
}
function draw(t = v.currentTime) {
  if (!d || tab !== 1 || !ts || !Number.isFinite(t)) return;
  let j = frame(t),
    c = ctx("overlay"),
    { w, h } = p.meta;
  c.clearRect(0, 0, w, h);
  lastT = t;
  let r = find(d.rallies, t),
    z = find(d.shots, t);
  rally = r;
  shot = z;
  $("velocity").hidden = !flags[7] || z?.speed == null || !!zoom || !!manual;

  if (z && (!selected || $("loop").value !== "单拍循环")) selected = z;
  let rows = r ? d.shots.filter((o) => o.rally === r.id) : [],
    key = [r?.id, z?.id, focus, d.shots.length].join("/");
  if (oldKey !== key) {
    oldKey = key;
    if (z?.speed != null) {
      $("velocity").innerHTML = "<small>水平均速估算</small> " + speedText(z);
      $("velocity").onclick = () => speedExplain(z.id);
    }
    $("badge").textContent = r
      ? "回合 " +
        String(r.number).padStart(2, "0") +
        "　/　" +
        (z ? "第 " + z.number + " 拍　" + z.tags.join(" · ") : "准备")
      : "非回合时段";
    $("rnum").textContent = r ? r.count + " 拍" : "—";
    $("info").innerHTML = z
      ? "<small>" +
        dot(z.player) +
        " " +
        esc(d.names[z.player]) +
        "</small><p><strong>" +
        z.tags.join(" · ") +
        "</strong></p>" +
        speedInfo(z) +
        "<p>" +
        z.direction +
        "　" +
        z.depth +
        "</p><small>" +
        z.source +
        " · " +
        z.confidence +
        "置信<br>" +
        (z.audio
          ? "声画差 " + Math.round((z.audio[0] - z.time) * 1000) + " ms"
          : "无匹配瞬态") +
        "</small><p>" +
        z.result +
        "</p>" +
        (z.bounce ? btn("落地复核 ↗", "landing()") : "<small>落点未知</small>")
      : "<small>双打场地 · 米</small><p>" +
        d.names
          .map((n, i) => dot(i) + " " + "ABCD"[i] + " " + esc(n))
          .join("<br>") +
        "</p>";
    $("live").innerHTML = rows.length
      ? rows.map((o) => item(o)).join("")
      : "<small>从下方选择回合</small>";
    let on = $("live").querySelector(".on");
    if (on)
      $("live").scrollTop = on.offsetTop - $("live").firstChild.offsetTop - 36;
    $("rallies").querySelector(".active")?.classList.remove("active");
    if (r && $(r.id)) {
      $(r.id).classList.add("active");
      $("rallies").scrollLeft =
        $(r.id).offsetLeft - $("rallies").firstChild.offsetLeft - 70;
    }
  }
  $("seek").value = t;
  $("time").textContent = clock(t) + " / " + fmt(p.meta.duration);
  $("frame").textContent = "帧 " + (j + 1) + " / " + ts.length;
  timeline(t);
  court("court", rows, t);
  if (flags[0] && r) {
    let lo = flags[5] ? r.start : Math.max(z?.time || r.start, t - 0.64),
      a = lb(ball, frame(lo), (r) => r[0]),
      b = lb(ball, j + 1, (r) => r[0]);
    if (b > a && (flags[5] || t - ts[ball[b - 1][0]] < 0.1)) {
      c.lineCap = "round";
      for (let i = a + 1; i < b; i++) {
        let [f, x, y] = ball[i - 1],
          [k, X, Y] = ball[i],
          dt = ts[k] - ts[f];
        if (dt > 0.094 || Math.hypot(X - x, Y - y) > w * (0.006 + dt * 1.34))
          continue;
        if (k - f > 1) c.setLineDash([3, 8]);
        let width = 2 + 5 * Math.max(0, 1 - (t - ts[k]) / 0.65);
        line(c, [x, y], [X, Y], "#17281299", width + 3);
        line(c, [x, y], [X, Y], "#efff35", width);
        c.setLineDash([]);
      }
      if (t - ts[ball[b - 1][0]] < 0.045)
        circle(c, ball[b - 1][1], ball[b - 1][2], 7, "#f5ff43");
    }
  }
  if (z)
    for (let [i, o] of [z, z.bounce].entries()) {
      if (flags[1 + i] && o?.pixel && t >= o.time && t - o.time < 0.34)
        circle(
          c,
          ...o.pixel,
          10 + 100 * (t - o.time),
          i ? "#eaff26" : "white",
          4,
        );
    }
  if (flags[3])
    for (let k = 0; k < 4; k++) {
      let pl = position(k, t);
      if (!pl) continue;
      let [, x, y, H] = pl;
      c.beginPath();
      c.ellipse(
        x,
        y,
        Math.max(17, H * 0.25),
        Math.max(5, H * 0.045),
        0,
        0,
        Math.PI * 2,
      );
      c.strokeStyle = focus === k ? "#edff36" : colors[k];
      c.lineWidth = focus === k ? 7 : 4;
      c.stroke();
      if (focus === k) {
        c.font = "bold 26px sans-serif";
        c.fillStyle = "#edff36";
        c.fillText("▼", x - 12, y - H - 14);
      }
    }
  if (manual === "court" || flags[6]) {
    let pts = anchors || d.courts.filter((x) => x[0] <= j).at(-1)?.[1];
    if (pts) courtGrid(c, pts);
  }
  if (manual === "court") {
    for (let i = 0; i < 4; i++) {
      let a = anchors[i];
      line(c, a, anchors[(i + 1) % 4], "#ddfa4d", 4);
      circle(c, ...a, 17, "#ddfa4d");
      c.fillStyle = "#101822";
      c.font = "22px sans-serif";
      c.fillText(i + 1, a[0] - 6, a[1] + 6);
    }
  }
  if (zoom) {
    let [x, y] = zoom.pixel,
      ww = w * 0.29,
      hh = ww * 0.65,
      X = x > w / 2 ? 24 : w - ww - 24,
      Y = 26;
    c.drawImage(
      v,
      ((x - ww / 7) / w) * v.videoWidth,
      ((y - hh / 7) / h) * v.videoHeight,
      (ww / 3.5 / w) * v.videoWidth,
      (hh / 3.5 / h) * v.videoHeight,
      X,
      Y,
      ww,
      hh,
    );
    c.strokeStyle = "#e9ff56";
    c.lineWidth = 4;
    c.strokeRect(X, Y, ww, hh);
    circle(c, X + ww / 2, Y + hh / 2, 24, "#edff55", 2);
    circle(c, x, y, 13, "#edff55", 2);
  }
}
function landing() {
  if (!shot?.bounce) return;
  zoom = shot.bounce;
  v.pause();
  seek(zoom.time + 0.0003);
  $("zoom").textContent = "收起";
  let u = zoom.uncertainty;
  hint(
    u
      ? "中心偏移 ±5 px 时，横向约 ±" +
          u[0] +
          " m，纵向约 ±" +
          u[1] +
          " m · 待复核"
      : "未标定 · 待复核",
  );
}
function hint(s = "") {
  $("hint").hidden = !s;
  $("hint").textContent = s;
}
$("zoom").onclick = () => {
  if (zoom) {
    zoom = null;
    hint();
    $("zoom").textContent = "放大";
    draw();
  } else if (shot?.bounce) landing();
  else {
    zoom = { pixel: [p.meta.w / 2, p.meta.h / 2] };
    hint("点击画面移动放大区");
    $("zoom").textContent = "收起";
    draw();
  }
};
$("layers").onclick = () =>
  modal(
    "显示图层",
    [
      "二维动态拖尾",
      "击球闪环",
      "落地扩散",
      "球员标识",
      "俯视移动路线",
      "保留本回合轨迹",
      "场地标线与球网地面位置",
      "球速估算",
    ]
      .map(
        (s, i) =>
          '<label><input type="checkbox" ' +
          (flags[i] ? "checked" : "") +
          ' onchange="flags[' +
          i +
          ']=this.checked;draw()"> ' +
          s +
          "</label>",
      )
      .join(""),
  );

function resetManual() {
  manual = null;
  drag = -1;
  anchors = null;
  zoom = null;
  hint();
  $("zoom").textContent = "放大";
  $("cal").textContent = "场地标定";
  draw();
}
async function edit(kind, value) {
  closeDlg();
  let now = v.currentTime;
  v.pause();
  d = await api(url("edit"), { kind, value });
  tr = await api(url("positions.json"));
  oldKey = "";
  resetManual();
  rallyButtons();
  $("focus").innerHTML =
    '<option value="-1">全场 · 所有球员</option>' + names();
  $("focus").value = focus;
  seek(now);
  notify(kind === "undo" ? "已撤销" : "修正已保存在本机");
  await refresh();
}
$("undo").onclick = () => edit("undo");
$("cal").onclick = () => {
  if (manual === "court") {
    let start =
      d.courts.filter((x) => x[0] <= frame(v.currentTime)).at(-1)?.[0] || 0;
    return edit("court", [start, anchors]);
  }
  v.pause();
  let { w, h } = p.meta;
  anchors = structuredClone(
    d.courts.filter((x) => x[0] <= frame(v.currentTime)).at(-1)?.[1] || [
      [w * 0.35, h * 0.4],
      [w * 0.65, h * 0.4],
      [w * 0.95, h * 0.8],
      [w * 0.05, h * 0.8],
    ],
  );
  manual = "court";
  $("cal").textContent = "保存四角";
  hint("按远左、远右、近右、近左拖动双打线交点 · Esc 取消");
  draw();
};
function coord(e) {
  let r = $("overlay").getBoundingClientRect();
  return [
    Math.round(((e.clientX - r.left) * p.meta.w) / r.width),
    Math.round(((e.clientY - r.top) * p.meta.h) / r.height),
  ];
}
$("overlay").onpointerdown = (e) => {
  let a = coord(e);
  if (manual === "court") {
    let distances = anchors.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]));
    drag = distances.indexOf(Math.min(...distances));
    e.target.setPointerCapture(e.pointerId);
    anchors[drag] = a;
    draw();
  } else if (manual) {
    let z = manual;
    jumpPoint(z, a);
  } else if (zoom) {
    zoom = { pixel: a };
    draw();
  } else $("play").click();
};
function jumpPoint(z, a) {
  let j = frame(v.currentTime);
  if (j <= z.frame || ts[j] >= z.end)
    return notify("请选择本拍击球后、下次击球前的帧");
  edit("shots", {
    ...z,
    bounce: {
      frame: j,
      pixel: a,
      time: ts[j],
      source: "人工修正",
      audio: null,
    },
  });
}
$("overlay").onpointermove = (e) => {
  if (drag >= 0) {
    anchors[drag] = coord(e);
    draw();
  }
};
$("overlay").onpointerup = $("overlay").onpointercancel = () => (drag = -1);
$("pedit").onclick = () =>
  modal(
    "球员身份",
    '<p class="dim">名称以开场站位为准。换边或遮挡造成误认时，可交换当前时段的身份和轨迹。</p>' +
      d.names
        .map(
          (n, i) =>
            "<label>" +
            dot(i) +
            " 球员 " +
            "ABCD"[i] +
            '<input id="nm' +
            i +
            '" maxlength="24" value="' +
            esc(n) +
            '"></label>',
        )
        .join("") +
      btn(
        "保存名称",
        "edit('names',[0,1,2,3].map(i=>$('nm'+i).value))",
        "main",
      ) +
      '<div class="flex"><select id="pa">' +
      names() +
      '</select><select id="pb">' +
      names() +
      '</select></div><label>起始秒<input id="sa" type="number" value="' +
      v.currentTime +
      '"></label><label>结束秒<input id="sb" type="number" value="' +
      p.meta.duration +
      '"></label>' +
      btn(
        "交换时段身份",
        "if($('pa').value!==$('pb').value)edit('swap',[+$('pa').value,+$('pb').value,frame(+$('sa').value),frame(+$('sb').value)])",
      ),
  );
function shotForm(add) {
  v.pause();
  let r = rally;
  if (!r) return notify("请先选中回合或新建回合");
  let z = add
    ? {
        rally: r.id,
        id: "u" + Date.now(),
        frame: frame(v.currentTime),
        tags: ["未知"],
        player: Math.max(focus, 0),
        confidence: "人工",
        speed: null,
      }
    : shot || d.shots.find((x) => x.rally === r.id);
  if (!z) return notify("本回合还没有击球");
  modal(
    add ? "补记击球" : "校正击球",
    '<label>源时间（秒）<input id="st" type="number" step=".001" value="' +
      ts[z.frame] +
      '"></label><label>击球球员<select id="sp">' +
      names() +
      '</select></label><div class="flex">' +
      types
        .map(
          (t) =>
            '<label><input type="checkbox" name="tags" value="' +
            t +
            '" ' +
            (z.tags.includes(t) ? "checked" : "") +
            ">" +
            t +
            "</label>",
        )
        .join("") +
      '</div><label>结果<select id="sr"><option value="">自动 / 待复核</option>' +
      ["界内", "出界", "下网", "制胜分", "非受迫性失误", "双误"]
        .map(
          (t) =>
            "<option " +
            (z.manualResult === t ? "selected" : "") +
            ">" +
            t +
            "</option>",
        )
        .join("") +
      '</select></label><div class="flex"><button id="ok" class="main">保存</button>' +
      (add
        ? ""
        : '<button id="setpoint">重标落点</button><button id="clearpoint">清除落点</button><button id="delete">删除此拍</button>') +
      "</div>",
  );
  $("sp").value = z.player;
  $("ok").onclick = () => {
    let t = +$("st").value;
    if (t < r.start || t >= r.end) return alert("时间应落在当前回合内");
    let tags = [...document.querySelectorAll("[name=tags]:checked")]
        .map((x) => x.value)
        .filter((x) => x !== "未知"),
      j = frame(t),
      a = ball[lb(ball, j, (x) => x[0])];
    let row = {
      ...z,
      tags: tags.length ? tags : ["未知"],
      frame: j,
      player: +$("sp").value,
      pixel: a?.[0] === j ? a.slice(1, 3) : null,
      manualResult: $("sr").value || undefined,
      audio: j === z.frame ? z.audio : null,
      foot: null,
    };
    if (row.bounce?.frame <= j) row.bounce = null;
    edit("shots", row);
  };
  if (!add) {
    $("setpoint").onclick = () => {
      closeDlg();
      zoom = null;
      manual = z;
      seek(z.bounce?.time || z.time + 0.3);
      hint("逐帧定位后点击球与地面接触处 · Esc 取消");
    };
    $("clearpoint").onclick = () => edit("shots", { ...z, bounce: null });
    $("delete").onclick = () => edit("shots", { id: z.id, delete: true });
  }
}
$("edit").onclick = () => shotForm(false);
$("add").onclick = () => shotForm(true);
function rangeForm(add) {
  v.pause();
  let r = add
    ? {
        id: "r" + Date.now(),
        start: v.currentTime,
        end: Math.min(p.meta.duration, v.currentTime + 5),
      }
    : rally;
  if (!r) return notify("请先定位到回合中");
  modal(
    "回合范围",
    '<label>开始秒<input type="number" id="rs" value="' +
      r.start +
      '"></label><label>结束秒<input type="number" id="re" value="' +
      r.end +
      '"></label><button id="ok" class="main">保存</button>',
  );
  $("ok").onclick = () => {
    let start = +$("rs").value,
      end = +$("re").value;
    if (
      start < 0 ||
      end <= start ||
      end > p.meta.duration ||
      d.rallies.some((a) => a.id !== r.id && a.start < end && a.end > start) ||
      d.shots.some((z) => z.rally === r.id && (z.time < start || z.time >= end))
    )
      return alert("范围必须有效，不重叠，并包含本回合的击球");
    edit("rallies", { ...r, start, end, active: [start, end] });
  };
}
$("newr").onclick = () => rangeForm(true);
$("er").onclick = () => rangeForm(false);
function resetFilters() {
  filters = {};
  setPlayerFilter(-1);
  filterUI();
  panels();
}
function setPlayerFilter(id) {
  focus = id;
  $("focus").value = id;
}
function filterUI() {
  let html =
    '<select id="who"><option value="-1">所有球员</option>' +
    names() +
    "</select>";
  for (let [key, labels] of Object.entries({
    tags: ["击球类型", ...types],
    velocity: ["球速状态", "有估算", "球速未知"],
    trust: [
      "证据筛选",
      "低置信",
      "中置信",
      "人工修正",
      "有匹配瞬态",
      "无匹配瞬态",
      "无落点",
      "疑似压线",
      "同队连续击球",
    ],
    direction: ["方向", "直线", "斜线", "未知"],
    depth: ["落地区域", "深球", "浅球", "底线附近", "未知"],
    result: [
      "击球结果",
      "疑似界内",
      "疑似出界",
      "待复核",
      "界内",
      "出界",
      "下网",
      "制胜分",
      "非受迫性失误",
      "双误",
    ],
  }))
    html +=
      '<select id="f' +
      key +
      '">' +
      labels
        .map(
          (v, i) =>
            '<option value="' +
            (i ? v : "") +
            '" ' +
            (filters[key] === v ? "selected" : "") +
            ">" +
            v +
            "</option>",
        )
        .join("") +
      "</select>";
  for (let [k, label] of Object.entries({
    length: "至少几拍",
    from: "开始秒",
    to: "结束秒",
    min: "最低 km/h",
    max: "最高 km/h",
  }))
    html +=
      '<input type="number" step="any" min="0" id="f' +
      k +
      '" placeholder="' +
      label +
      '" title="' +
      label +
      '" value="' +
      (filters[k] || "") +
      '">';
  $("filters").innerHTML = html + btn("重置", "resetFilters()");
  $("who").value = focus;
  $("filters").onchange = (e) => {
    if (e.target.id === "who") focus = +$("who").value;
    else filters[e.target.id.slice(1)] = e.target.value;
    $("focus").value = focus;
    panels();
  };
}
function evidenceMatch(z, k) {
  if (!k) return true;
  if (k === "人工修正") return z.source === k;
  if (k === "有匹配瞬态") return !!z.audio;
  if (k === "无匹配瞬态") return !z.audio;
  if (k === "无落点") return !z.bounce;
  if (k === "疑似压线") {
    if (!z.bounce?.court || !z.bounce.uncertainty) return false;
    let [x, y] = z.bounce.court,
      [dx, dy] = z.bounce.uncertainty;
    return (
      Math.min(Math.abs(x), Math.abs(10.97 - x)) <= dx ||
      Math.min(Math.abs(y), Math.abs(y - 23.77)) <= dy
    );
  }
  if (k === "同队连续击球") {
    let prev = d.shots[d.shots.indexOf(z) - 1];
    return (
      prev?.rally === z.rally &&
      Math.floor(prev.player / 2) === Math.floor(z.player / 2)
    );
  }
  return z.confidence + "置信" === k;
}
function filtered() {
  let f = filters;
  return d.shots.filter(
    (z) =>
      (focus < 0 || z.player === focus) &&
      (!f.velocity || (f.velocity === "有估算") === (z.speed != null)) &&
      evidenceMatch(z, f.trust) &&
      (!f.tags || z.tags.includes(f.tags)) &&
      (!f.direction || z.direction === f.direction) &&
      (!f.depth ||
        z.depth === f.depth ||
        (f.depth === "底线附近" &&
          z.bounce?.court &&
          Math.min(z.bounce.court[1], 23.77 - z.bounce.court[1]) <= 2)) &&
      (!f.result || f.result === z.result) &&
      (!f.length ||
        d.rallies.find((r) => r.id === z.rally)?.count >= +f.length) &&
      (!f.from || z.time >= +f.from) &&
      (!f.to || z.time <= +f.to) &&
      (!f.min || (z.speed != null && z.speed >= +f.min)) &&
      (!f.max || (z.speed != null && z.speed <= +f.max)),
  );
}
function card(name, value, note = "") {
  return (
    '<div class="box card"><small>' +
    name +
    '</small><div class="num">' +
    value +
    "</div><small>" +
    note +
    "</small></div>"
  );
}
function panel(title, body) {
  return '<div class="box panel"><h3>' + title + "</h3>" + body + "</div>";
}
function map(title, id) {
  return panel(
    title,
    '<canvas class="map" id="' + id + '" width="440" height="800"></canvas>',
  );
}
function bars(rows, key, labels, player = focus) {
  let count = (t) =>
      rows.filter((z) => (key === "tags" ? z.tags.includes(t) : z[key] === t))
        .length,
    n = rows.length,
    u = count("未知");
  return (
    '<div class="bars">' +
    labels
      .map((t) => {
        let k = count(t),
          f = n ? num((k * 100) / n) : 0;
        return (
          btn(
            t +
              "<small>" +
              k +
              " / " +
              n +
              "　" +
              (n ? f + "%" : "—") +
              "　未知 " +
              u +
              "</small>",
            "setPlayerFilter(" +
              player +
              ");filters." +
              key +
              "='" +
              t +
              "';page(2)",
          ) +
          '<div class="bar"><i style="width:' +
          f +
          '%"></i></div>'
        );
      })
      .join("") +
    "</div>"
  );
}
function highlights(a) {
  let rows = d.rallies
    .map((r) => ({
      ...r,
      score: a
        .filter((z) => z.rally === r.id)
        .reduce(
          (s, h) =>
            s +
            1 +
            (h.audio?.length ? 0.5 : 0) +
            (h.tags.some((t) => ["截击", "高压"].includes(t)) ? 0.65 : 0),
          0,
        ),
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, focus < 0 ? 7 : 5);
  return (
    '<div class="cards" style="grid-template-columns:repeat(auto-fit,minmax(245px,1fr))">' +
    rows
      .map(
        (r) =>
          '<button class="card box" onclick="rr(\'' +
          r.id +
          '\')"><video muted playsinline preload="metadata" src="' +
          url("play.mp4") +
          "#t=" +
          num(r.start + 1) +
          '"></video>▶ 回合 ' +
          r.number +
          " · " +
          r.count +
          " 拍　<small>" +
          fmt(r.start) +
          " – " +
          fmt(r.end) +
          "</small></button>",
      )
      .join("") +
    "</div>"
  );
}
function panels() {
  let el = $("content");
  if (tab === 7) {
    el.innerHTML = panel(
      "本机项目",
      P.map(
        (x, i) =>
          '<div class="item"><b>' +
          esc(x.meta.name) +
          "</b> " +
          fmt(x.meta.duration) +
          " · " +
          x.meta.width +
          "×" +
          x.meta.height +
          "<small>" +
          x.id +
          '</small><span class="sp"></span>' +
          (x.ready ? btn("打开", "load(P[" + i + "].id)") : "") +
          btn(
            x.job?.running ? "查看进度" : x.ready ? "重新分析" : "开始分析",
            "chooseJob(" + i + ")",
            "main",
          ) +
          "</div>",
      ).join("") || "请选择或拖入视频",
    );
    return;
  }
  let a = tab === 0 ? d.shots : filtered(),
    rs = d.rallies.filter((r) => a.some((z) => z.rally === r.id)),
    sec = rs.reduce((s, r) => s + r.active[1] - r.active[0], 0),
    dur = p.meta.duration;
  if (tab === 8) {
    el.innerHTML = speedPage(a);
    return;
  }
  let summary =
    '<div class="cards">' +
    card("候选回合", rs.length) +
    card(
      "候选击球",
      a.length,
      "未知类型 " + a.filter((z) => z.tags.includes("未知")).length,
    ) +
    card("有落点", a.filter((z) => z.bounce).length, "单机位 · 待复核") +
    card(
      "每回合平均",
      rs.length ? num(a.length / rs.length) : "—",
      a.length + " 拍 / " + rs.length + " 回合",
    ) +
    velocityCards(a) +
    card("最长回合", Math.max(0, ...rs.map((r) => r.count)) + " 拍") +
    "</div>";
  let list = panel(
    "击球记录 · " + a.length,
    '<div class="list">' +
      (a.map((z) => item(z, true)).join("") || "没有匹配记录") +
      "</div>",
  );
  let tech = panel("击球类型 · 可多选计数", bars(a, "tags", types)),
    dir = panel(
      "方向与深度",
      bars(a, "direction", ["直线", "斜线", "未知"]) +
        bars(a, "depth", ["深球", "浅球", "未知"]) +
        "<small>球速按击球至首落点的水平位移估算。未知拍不计入平均。一发、二发、双误、得分未做自动推断。</small>",
    );
  if (tab === 0) {
    let m = p.meta,
      l = geom.quality.map((x) => x[0]);
    el.innerHTML =
      summary +
      '<div class="cols">' +
      panel(
        "有效时间估算",
        '<div class="num">' +
          fmt(sec) +
          " / " +
          fmt(dur) +
          "</div><p>" +
          num((sec / dur) * 100) +
          "% · " +
          num(sec) +
          " / " +
          num(dur) +
          " 秒 · 未分段 " +
          num(dur - sec) +
          " 秒</p><br>" +
          btn("▶ 仅播放回合", "sequence(d.rallies)", "main"),
      ) +
      panel(
        "原片质量与覆盖",
        "<p>" +
          m.width +
          " × " +
          m.height +
          "　" +
          esc(m.codec) +
          "　" +
          num(ts.length / dur, 3) +
          " fps · " +
          (m.sample || "无音频") +
          " Hz</p><p>旋转 " +
          m.rotation +
          "° · 音频起点差 " +
          num(m.audioOffset * 1000, 2) +
          " ms · " +
          d.format +
          "</p><p>" +
          ts.length +
          " 帧已扫描 · " +
          ball.length +
          " 帧轨迹候选</p><p>亮度 " +
          Math.min(...l) +
          "–" +
          Math.max(...l) +
          " · 疑似切镜 " +
          geom.cuts.length +
          " · 标定段 " +
          d.courts.length +
          "</p><small>远端遮挡和球网重叠时可能漏检，声音只作辅助。</small>",
      ) +
      "</div>" +
      highlights(a);
    return;
  }
  if (tab === 2) {
    el.innerHTML =
      summary +
      '<div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,410px),1fr))">' +
      list +
      tech +
      "</div>";
  }
  if (tab === 3) {
    el.innerHTML =
      summary +
      '<div class="cols">' +
      map("落点 · 点击回放", "scatter") +
      map("落点密度", "density") +
      list +
      "</div>";
    court("scatter", a);
    court("density", a, null, true);
  }
  if (tab === 4) {
    let ids = focus < 0 ? [0, 1, 2, 3] : [focus],
      groups = [];
    el.innerHTML =
      '<div class="cols">' +
      ids
        .map((k) => {
          let ranges = rs.filter((r) =>
              a.some((z) => z.rally === r.id && z.player === k),
            ),
            pts = tr[k]
              .filter(
                (z) =>
                  z.length >= 7 &&
                  ranges.some(
                    (r) => ts[z[0]] >= r.start && ts[z[0]] <= r.end,
                  ) &&
                  z[5] > -3 &&
                  z[5] < 14 &&
                  z[6] > -5 &&
                  z[6] < 29,
              )
              .map((z) => [...z, k]);
          groups.push([k, pts]);
          let left = pts.filter((z) => z[5] < 5.485).length,
            net = pts.filter((z) => Math.abs(z[6] - 11.885) < 5).length,
            base = pts.filter((z) => Math.min(z[6], 23.77 - z[6]) < 3).length;
          return panel(
            dot(k) +
              " " +
              esc(d.names[k]) +
              "　" +
              a.filter((z) => z.player === k).length +
              " 拍",
            '<canvas class="map" id="heat' +
              k +
              '" width="440" height="800"></canvas><p>站位样本 ' +
              pts.length +
              " · 左 " +
              left +
              " / 右 " +
              (pts.length - left) +
              "</p><p>近网 " +
              net +
              " · 底线区 " +
              base +
              "</p><small>只计有脚点的参与回合，点击跳转。遮挡和检测抖动使距离不可靠。</small>",
          );
        })
        .join("") +
      "</div>" +
      list;
    for (let [k, pts] of groups) court("heat" + k, [], null, true, pts);
  }
  if (tab === 5)
    el.innerHTML =
      summary +
      velocityPlot(a) +
      '<div class="cols">' +
      tech +
      dir +
      panel(
        "回合长度 · 点击回放",
        [...new Set(rs.map((x) => x.count))]
          .sort((a, b) => a - b)
          .map((n) => {
            let b = rs.filter((r) => r.count === n);
            return btn(
              n + " 拍　" + b.length + " 回合",
              "sequence(d.rallies.filter(r=>[" +
                b.map((r) => r.number) +
                "].includes(r.number)))",
              "item",
            );
          })
          .join(""),
      ) +
      '</div><div class="cols">' +
      d.names
        .map((name, i) =>
          panel(
            dot(i) + " " + esc(name),
            bars(
              a.filter((z) => z.player === i),
              "tags",
              ["正手", "反手", "发球", "截击", "高压"],
              i,
            ),
          ),
        )
        .join("") +
      "</div>";
  if (tab === 6)
    el.innerHTML =
      '<p class="dim">按拍数、声画匹配和网前动作排序 · 选择卡片可看完整回合。导出筛选按拍剪辑，顶部导出可生成完整回合精选。</p><br>' +
      highlights(a) +
      list;
}
async function chooseJob(i) {
  await load(P[i].id);
  if (!p.job?.running) await run();
  else historyJob = true;
}
(async () => {
  await refresh();
  const query = new URLSearchParams(location.search);
  await load(
    query.get("project") || localStorage.getItem("rally-project") || "full",
  );
  if (d && (!query.has("project") || p.id === query.get("project"))) {
    if (query.get("view") === "speed") {
      if (/^[0-3]$/.test(query.get("player")))
        setPlayerFilter(Number(query.get("player")));
      page(8);
    }
    const shotLink = d.shots.find((z) => z.id === query.get("shot"));
    if (shotLink) single(shotLink, false);
  }
  historyJob = !!p?.job?.running;
})();

// Unit square to quadrilateral. Interior geometry uses the official court proportions.
function courtGrid(c, pts) {
  let [[a, b], [e, f], [g, h], [i, j]] = pts;
  let dx = e - g,
    dy = f - h,
    tx = i - g,
    ty = j - h,
    u = a - e + g - i,
    v = b - f + h - j,
    den = dx * ty - tx * dy;
  if (!den) return;
  let q = (u * ty - tx * v) / den,
    r = (dx * v - u * dy) / den;
  function map(x, y) {
    x /= 10.97;
    y /= 23.77;
    let k = q * x + r * y + 1;
    return [
      ((e - a + q * e) * x + (i - a + r * i) * y + a) / k,
      ((f - b + q * f) * x + (j - b + r * j) * y + b) / k,
    ];
  }
  for (let x of [0, 1.37, 5.485, 9.6, 10.97])
    line(
      c,
      map(x, x === 5.485 ? 5.485 : 0),
      map(x, x === 5.485 ? 18.285 : 23.77),
      "#cbffefbb",
      3,
    );
  for (let y of [0, 5.485, 11.885, 18.285, 23.77]) {
    let x = y === 11.885 ? -0.914 : y === 0 || y === 23.77 ? 0 : 1.37;
    line(
      c,
      map(x, y),
      map(10.97 - x, y),
      y === 11.885 ? "#f3e483dc" : "#cbffefc0",
      3,
    );
  }
}
function focusText() {
  modal(
    "选择重点球员",
    '<label>开场特征<input id="query" placeholder="例如，我是开场远端穿黑衣的球员"></label><p id="suggest"></p><small>按项目里的开场名称匹配，身份校正可修改名称。</small>',
  );
  $("query").oninput = () => {
    let q = $("query").value,
      s = d.names
        .map((n, k) => [k, [...new Set(q)].filter((a) => n.includes(a)).length])
        .sort((a, b) => b[1] - a[1]);
    $("suggest").innerHTML = s
      .map(([k]) =>
        btn(
          dot(k) + " " + esc(d.names[k]),
          "pickFocus(" + k + ")",
          s[0][1] > 0 && s[0][0] === k ? "main" : "",
        ),
      )
      .join(" ");
  };
  $("query").oninput();
  $("query").focus();
}
function pickFocus(i) {
  closeDlg();
  $("focus").value = i;
  $("focus").dispatchEvent(new Event("change"));
  let z = d.shots.find((z) => z.player === i);
  if (z) single(z, false);
}
