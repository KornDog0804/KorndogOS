(function () {
  const layouts = window.KORN_TEMPLATE_LAYOUTS || {};

  function safeSlug(value) {
    return String(value || "korndog")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not load image"));
      img.src = src;
    });
  }

  function drawCoverImage(ctx, img, x, y, w, h, radius = 0) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const ox = x + (w - dw) / 2;
    const oy = y + (h - dh) / 2;

    ctx.save();

    if (radius > 0) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, radius);
      ctx.clip();
    } else {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
    }

    ctx.drawImage(img, ox, oy, dw, dh);
    ctx.restore();
  }

  function fitCanvasText(ctx, text, maxWidth, maxSize, minSize, family) {
    let size = maxSize;

    while (size > minSize) {
      ctx.font = `900 ${size}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth) break;
      size -= 1;
    }

    return size;
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const lines = [];

    String(text || "").split("\n").forEach(paragraph => {
      if (!paragraph.trim()) {
        lines.push("");
        return;
      }

      let line = "";

      paragraph.split(/\s+/).forEach(word => {
        const test = line ? `${line} ${word}` : word;

        if (ctx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      });

      if (line) lines.push(line);
    });

    return lines;
  }

  async function buildCrateDigs(data) {
    const layout = layouts.crate_digs;
    const bg = await loadImage(layout.background);

    const canvas = document.createElement("canvas");
    canvas.width = bg.naturalWidth || bg.width;
    canvas.height = bg.naturalHeight || bg.height;

    const ctx = canvas.getContext("2d");
    ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);

    const sx = canvas.width / 100;
    const sy = canvas.height / 100;

    const drawField = (key, value) => {
      const field = layout.fields[key];
      const text = String(value || "");
      if (!text) return;

      const x = parseFloat(field.left) * sx;
      const y = parseFloat(field.top) * sy;
      const width = field.width === "auto"
        ? canvas.width
        : parseFloat(field.width) * sx;

      const family = field.fontFamily || "Arial, sans-serif";
      const size = fitCanvasText(
        ctx,
        text,
        width,
        field.maxFont * (canvas.width / 1443),
        field.minFont * (canvas.width / 1443),
        family
      );

      ctx.font = `900 ${size}px ${family}`;
      ctx.fillStyle = field.color || "#ffffff";
      ctx.textAlign = field.align || "center";
      ctx.textBaseline = "top";
      ctx.shadowColor = "#000000";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;

      let drawX = x;

      if (field.align === "center") drawX = x;
      if (field.align === "left") drawX = x;
      if (field.align === "right") drawX = x;

      if (key === "whyDig") {
        const blockWidth = parseFloat(field.width) * sx;
        const lines = wrapCanvasText(ctx, text, blockWidth);
        const lineHeight = size * (field.lineHeight || 1.4);

        lines.slice(0, 8).forEach((line, index) => {
          ctx.fillText(line, drawX, y + index * lineHeight);
        });
      } else {
        ctx.fillText(text, drawX, y);
      }

      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    };

    drawField("artist", data.artist);
    drawField("song", data.song);
    drawField("genre", data.genre);
    drawField("soundsLike", data.soundsLike);
    drawField("whyDig", data.whyDig);
    drawField("rating", data.rating);

    return canvas;
  }

  async function buildWhatsSpinning(data) {
    const layout = layouts.whats_spinning_today;
    const [bg, photo] = await Promise.all([
      loadImage(layout.background),
      loadImage(data.photoUrl)
    ]);

    const canvas = document.createElement("canvas");
    canvas.width = bg.naturalWidth || bg.width;
    canvas.height = bg.naturalHeight || bg.height;

    const ctx = canvas.getContext("2d");
    ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);

    const frame = layout.photoFrame;
    const x = frame.left / 100 * canvas.width;
    const y = frame.top / 100 * canvas.height;
    const w = frame.width / 100 * canvas.width;
    const h = frame.height / 100 * canvas.height;

    drawCoverImage(ctx, photo, x, y, w, h);

    return canvas;
  }

  async function buildStreamingNashville(data) {
    const layout = layouts.now_streaming_nashville;
    const [bg, photo] = await Promise.all([
      loadImage(layout.background),
      loadImage(data.photoUrl)
    ]);

    const canvas = document.createElement("canvas");
    canvas.width = layout.canvas.width;
    canvas.height = layout.canvas.height;

    const ctx = canvas.getContext("2d");
    ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);

    const frame = layout.photoFrame;
    drawCoverImage(
      ctx,
      photo,
      frame.left,
      frame.top,
      frame.width,
      frame.height,
      frame.radius || 0
    );

    const drawMeta = (key, value) => {
      const field = layout.fields[key];
      const text = String(value || "");
      if (!text) return;

      const size = fitCanvasText(
        ctx,
        text,
        field.width,
        field.maxFont,
        field.minFont,
        "Arial, sans-serif"
      );

      ctx.font = `900 ${size}px Arial, sans-serif`;
      ctx.fillStyle = field.color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,.95)";
      ctx.shadowBlur = 12;
      ctx.fillText(
        text,
        field.left + field.width / 2,
        field.top + field.height / 2
      );
      ctx.shadowBlur = 0;
    };

    drawMeta("title", data.title);
    drawMeta("artist", data.artist);
    drawMeta("album", data.album);

    return canvas;
  }

  async function render(templateId, data) {
    if (templateId === "crate_digs") {
      return buildCrateDigs(data);
    }

    if (templateId === "whats_spinning_today") {
      return buildWhatsSpinning(data);
    }

    if (templateId === "now_streaming_nashville") {
      return buildStreamingNashville(data);
    }

    throw new Error(`Unsupported template: ${templateId}`);
  }

  function downloadCanvas(canvas, filename) {
    const link = document.createElement("a");
    link.download = filename;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  function canvasBlob(canvas) {
    return new Promise(resolve => {
      canvas.toBlob(resolve, "image/png");
    });
  }

  window.KornGraphicRenderer = {
    render,
    downloadCanvas,
    canvasBlob,
    safeSlug
  };
})();
