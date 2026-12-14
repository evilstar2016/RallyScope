// Speed and playback rate are independent. Missing estimates stay null.
function measured(rows) {
  const ok = rows.filter((z) => Number.isFinite(z.speed));
  const best = ok.reduce((a, z) => (!a || a.speed < z.speed ? z : a), null);
  const mean = ok.length
    ? num(ok.reduce((s, z) => s + z.speed, 0) / ok.length)
    : null;
  return { ok, best, mean, unknown: rows.length - ok.length };
}
function speedText(z) {
  return Number.isFinite(z?.speed) ? "≈ " + z.speed + " km/h" : "球速未知";
}
function speedExplain(id) {
  v.pause();
  const z = d.shots.find((z) => z.id === id),
    e = z.speedInfo || {};
  const note =
    '<p class="dim">单机位估算击球到首落点的平均水平速度。用球员脚点约束击球深度，通过连续球路检验。结果无法代表雷达测得的出拍瞬时速度。</p>';
  const controls =
    btn(
      "查看击球",
      "closeDlg();single(d.shots.find(x=>x.id==='" + id + "'),false)",
    ) +
    (z.bounce
      ? btn(
          "复核落点",
          "closeDlg();single(d.shots.find(x=>x.id==='" +
            id +
            "'),false);landing()",
        )
      : "");
  const value =
    z.speed == null
      ? "<p>未估算 · " + esc(e.reason || "观测不足") + "</p>"
      : '<div class="velocityBig">' +
        speedText(z) +
        "</div><p>水平位移约 " +
        num(e.horizontalMetres, 2) +
        " m ÷ " +
        num(e.seconds, 3) +
        " s × 3.6</p>" +
        "<p>轨迹观测 " +
        e.observed +
        " / " +
        e.frames +
        " 帧 · 检验帧中位误差 " +
        e.medianErrorPx +
        " px</p>" +
        "<p>输入扰动范围 " +
        e.range.join("–") +
        ' km/h</p><p class="dim">按 1080p 尺度测试脚点和落点 ±5 像素、击球点 ±3 像素、击球深度 ±1 米和飞行时长 ±2 帧。此范围只反映这些扰动，未包含标定和事件误判等误差。</p>';
  modal(
    "球速依据 · " + clock(z.time),
    "<p>" +
      dot(z.player) +
      " " +
      esc(d.names[z.player]) +
      "　" +
      esc(z.tags.join(" · ")) +
      "</p>" +
      value +
      note +
      '<div class="flex">' +
      controls +
      "</div>",
  );
}
function speedInfo(z) {
  return (
    btn(
      speedText(z) + " ↗",
      "speedExplain('" + z.id + "')",
      "velocityDetail",
    ) +
    (z.speed != null
      ? '<small class="band">水平均速估算 · ' +
        z.speedInfo.range.join("–") +
        "</small>"
      : "")
  );
}
function velocityCards(rows) {
  const { best, mean, ok, unknown } = measured(rows);
  if (!best)
    return card(
      "平均水平球速",
      "—",
      "可估 " + ok.length + " / " + rows.length + " 拍 · 未知 " + unknown,
    );
  return (
    card(
      "平均水平球速 · km/h",
      "≈ " + mean,
      "可估 " + ok.length + " / " + rows.length + " 拍 · 未知 " + unknown,
    ) +
    '<button class="box card fastest" onclick="go(\'' +
    best.id +
    '\')"><small>最快单拍均速 · km/h</small><div class="num">≈ ' +
    best.speed +
    " ↗</div><small>" +
    esc(d.names[best.player]) +
    " · " +
    fmt(best.time) +
    "</small></button>"
  );
}
function velocityPlot(rows) {
  const { ok, mean } = measured(rows);
  if (!ok.length)
    return panel(
      "球速变化",
      "<p>当前筛选下没有可估算的击球。可清除筛选，或点击未知记录查看原因。</p>",
    );
  const top = Math.max(
    20,
    Math.ceil(Math.max(...ok.map((z) => z.speedInfo.range[1])) / 20) * 20,
  );
  const width = Math.max(760, ok.length * 17 + 96),
    left = 54,
    right = width - 26;
  const y = (s) => 205 - (s / top) * 172;
  let chart =
    '<svg role="group" aria-label="各拍水平均速及扰动范围" width="' +
    width +
    '" height="246" viewBox="0 0 ' +
    width +
    ' 246">';
  for (let i = 0; i <= 4; i++) {
    const level = (i * top) / 4;
    chart +=
      '<path d="M' +
      left +
      " " +
      y(level) +
      " H" +
      right +
      '" stroke="#293f50"/><text x="40" y="' +
      (y(level) + 4) +
      '" text-anchor="end">' +
      level +
      "</text>";
  }
  chart +=
    '<path d="M' +
    left +
    " " +
    y(mean) +
    " H" +
    right +
    '" stroke="#ddfa4d" stroke-dasharray="5 5"/>';
  ok.forEach((z, i) => {
    const x =
        ok.length === 1
          ? width / 2
          : left + 9 + ((right - left - 18) * i) / (ok.length - 1),
      [lo, hi] = z.speedInfo.range;
    const label = esc(
      clock(z.time) +
        "  " +
        d.names[z.player] +
        "　" +
        speedText(z) +
        "　" +
        lo +
        "–" +
        hi +
        " km/h",
    );
    chart +=
      '<g role="button" tabindex="0" aria-label="' +
      label +
      '" onclick="go(\'' +
      z.id +
      "')\" onkeydown=\"if(event.key==='Enter')this.dispatchEvent(new MouseEvent('click'))\">" +
      "<title>" +
      label +
      '</title><rect x="' +
      (x - 8) +
      '" width="16" y="14" height="202" fill="transparent"/><path d="M' +
      x +
      " " +
      y(lo) +
      " V" +
      y(hi) +
      '" stroke="' +
      colors[z.player] +
      '" stroke-width="3" opacity=".5"/>' +
      '<circle cx="' +
      x +
      '" cy="' +
      y(z.speed) +
      '" r="5" fill="' +
      colors[z.player] +
      '"/></g>';
    if (i % Math.max(1, Math.ceil(ok.length / 12)) === 0)
      chart +=
        '<text x="' +
        x +
        '" y="231" text-anchor="middle">' +
        fmt(z.time) +
        "</text>";
  });
  const legend = d.names.map((n, i) => dot(i) + " " + esc(n)).join("　　 ");
  return (
    '<div class="box panel velocityPlot"><div class="row"><b>逐拍水平均速估算 · km/h</b><span class="sp"></span><small class="link">虚线为样本均值 ' +
    mean +
    '</small></div><div class="speedScroller">' +
    chart +
    "</svg></div><p>" +
    legend +
    '</p><p class="dim">按可估拍的时间顺序排列。圆点可跳转，竖线表示输入扰动范围。单机位估算取击球至首落点的水平位移和时长，未知拍不参与统计。</p></div>'
  );
}
function speedPage(rows) {
  const { ok, unknown } = measured(rows);
  const shown = [...rows].sort((a, b) => (b.speed ?? -1) - (a.speed ?? -1));
  const cards = d.names
    .map((n, k) => {
      if (focus !== -1 && focus !== k) return "";
      const group = rows.filter((z) => z.player === k),
        s = measured(group);
      return (
        '<button class="box card" onclick="setPlayerFilter(' +
        k +
        ');page(8)">' +
        dot(k) +
        " " +
        esc(n) +
        '<div class="num">' +
        (s.mean == null ? "—" : "≈ " + s.mean) +
        " <small>km/h</small></div><small>最高 " +
        (s.best?.speed ?? "—") +
        " · 可估 " +
        s.ok.length +
        " / " +
        group.length +
        " · 未知 " +
        s.unknown +
        "</small></button>"
      );
    })
    .join("");
  return (
    '<div class="cards">' +
    velocityCards(rows) +
    card(
      "可估拍数",
      ok.length + " / " + rows.length,
      "未知 " + unknown + " 拍",
    ) +
    "</div>" +
    velocityPlot(rows) +
    '<div class="cards">' +
    cards +
    "</div>" +
    panel(
      "逐拍依据 · 按球速降序",
      '<div class="list">' +
        shown
          .map(
            (z) =>
              '<div class="velocityRow">' +
              item(z, true) +
              btn(
                z.speed == null
                  ? esc(z.speedInfo?.reason || "未知")
                  : z.speedInfo.range.join("–") + " km/h",
                "speedExplain('" + z.id + "')",
                "why",
              ) +
              "</div>",
          )
          .join("") +
        "</div>",
    )
  );
}
