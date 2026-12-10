// Initialize medium zoom.
$(document).ready(function () {
  medium_zoom = mediumZoom("[data-zoomable]", {
    background: getComputedStyle(document.documentElement).getPropertyValue("--global-bg-color") + "ee", // + 'ee' for trasparency.
  });

  // medium-zoom enlarges the small on-page image with a CSS transform, and browsers draw
  // that from the thumbnail-sized render, so a zoomed photo looks blurry. When the zoom
  // animation ends, lay a copy of the image over it at its real size so the browser draws
  // it from the full-resolution file. Remove the copy as soon as the zoom starts closing.
  let sharpCopy = null;
  let openCount = 0;

  function removeSharpCopy() {
    openCount += 1;
    if (sharpCopy) {
      sharpCopy.remove();
      sharpCopy = null;
    }
  }

  medium_zoom.on("opened", function () {
    const zoomed = document.querySelector(".medium-zoom-image--opened");
    if (!zoomed) return;

    removeSharpCopy();
    const thisOpen = openCount;
    const rect = zoomed.getBoundingClientRect();
    const copy = document.createElement("img");
    copy.src = zoomed.currentSrc || zoomed.src;
    copy.alt = zoomed.alt;
    copy.setAttribute("aria-hidden", "true");
    Object.assign(copy.style, {
      position: "absolute",
      left: rect.left + window.scrollX + "px",
      top: rect.top + window.scrollY + "px",
      width: rect.width + "px",
      height: rect.height + "px",
      zIndex: getComputedStyle(zoomed).zIndex,
      borderRadius: getComputedStyle(zoomed).borderRadius,
      cursor: "zoom-out",
    });
    copy.addEventListener("click", function () {
      medium_zoom.close();
    });

    const show = function () {
      // Skip if the zoom was closed (or reopened) while the copy was decoding.
      if (thisOpen !== openCount || !zoomed.isConnected) return;
      sharpCopy = copy;
      document.body.appendChild(copy);
    };
    (copy.decode ? copy.decode() : Promise.resolve()).then(show, function () {});
  });

  medium_zoom.on("close", removeSharpCopy);
  medium_zoom.on("closed", removeSharpCopy);
});
