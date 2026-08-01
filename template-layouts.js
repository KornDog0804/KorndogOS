window.KORN_TEMPLATE_LAYOUTS = {
  crate_digs: {
    id: "crate_digs",
    name: "Zombie Kitty's Crate Digs",
    background: "https://korndogrecords.com/images/discovery-template.png",
    outputWidth: 1443,
    type: "text-overlay",
    requiresPhoto: false,

    fields: {
      artist: {
        top: "31.4%",
        left: "76%",
        width: "28%",
        minFont: 8,
        maxFont: 22,
        align: "center",
        nowrap: true
      },

      song: {
        top: "37.2%",
        left: "76%",
        width: "28%",
        minFont: 7,
        maxFont: 22,
        align: "center",
        nowrap: true
      },

      genre: {
        top: "43%",
        left: "76%",
        width: "28%",
        minFont: 7,
        maxFont: 22,
        align: "center",
        nowrap: true
      },

      soundsLike: {
        top: "48.8%",
        left: "76%",
        width: "30%",
        minFont: 5,
        maxFont: 19,
        align: "center",
        nowrap: true,
        scaleX: 0.88
      },

      whyDig: {
        top: "79.2%",
        left: "8.8%",
        width: "42.5%",
        height: "15%",
        minFont: 7,
        maxFont: 19,
        align: "left",
        nowrap: false,
        lineHeight: 1.55,
        translate: false
      },

      rating: {
        top: "67.7%",
        left: "63.2%",
        width: "auto",
        minFont: 10,
        maxFont: 19,
        align: "right",
        translate: false,
        color: "#39ff14",
        fontFamily: "Impact, Arial Black, Arial, sans-serif"
      }
    },

    downloads: [
      { id: "standard", label: "Download Crate Digs PNG" }
    ]
  },

  whats_spinning_today: {
    id: "whats_spinning_today",
    name: "What's Spinning Today",
    background: "https://korndogrecords.com/images/zombie-kitty-template.png",
    type: "photo-frame",
    requiresPhoto: true,

    photoFrame: {
      left: 50.5,
      top: 47.5,
      width: 36.5,
      height: 29.5
    },

    downloads: [
      { id: "standard", label: "Download Clean Graphic" },
      { id: "facebook", label: "Download Facebook Flyer" },
      { id: "instagram-feed", label: "Download Instagram Feed" },
      { id: "instagram-story", label: "Download Instagram Story" }
    ]
  },

  now_streaming_nashville: {
    id: "now_streaming_nashville",
    name: "Now Streaming Nashville",
    background: "https://korndogrecords.com/images/korndog-stream-template-nashville.png",
    type: "streaming-poster",
    requiresPhoto: true,

    canvas: {
      width: 1024,
      height: 1536
    },

    photoFrame: {
      left: 536,
      top: 509,
      width: 448,
      height: 434,
      radius: 16
    },

    fields: {
      title: {
        left: 635,
        top: 958,
        width: 310,
        height: 34,
        minFont: 14,
        maxFont: 26,
        color: "#b6ff2c"
      },

      artist: {
        left: 635,
        top: 1024,
        width: 310,
        height: 34,
        minFont: 14,
        maxFont: 26,
        color: "#b000ff"
      },

      album: {
        left: 635,
        top: 1096,
        width: 310,
        height: 34,
        minFont: 14,
        maxFont: 26,
        color: "#b6ff2c"
      }
    },

    downloads: [
      { id: "standard", label: "Download Standard Poster" },
      { id: "facebook", label: "Download Facebook Poster" },
      { id: "instagram", label: "Download Instagram Poster" }
    ]
  }
};
