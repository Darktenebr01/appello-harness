/* Appello Harness live demo backend shim.
 * Inlined into docs/demo.html by tools/build_demo.py, before the real web UI
 * script. It replaces the same-origin bridge endpoints with an in-browser
 * simulation, so the page runs on static GitHub Pages with no server. */
(function () {
  "use strict";
  window.__APPELLO_DEMO__ = true;

  const VERSION = "appello-demo-1.9.16";
  const NOW = Date.now();
  const AGENT_DIR = "C:\\Users\\demo\\.pi\\agent";
  const WORKSPACE_PATH = "C:\\Users\\demo\\projects\\health-api";
  const CURRENT_SESSION_FILE = "C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T12-01-00Z_health.jsonl";
  const DEMO_MEMORY_PATH = "C:\\Users\\demo\\.pi\\agent\\session-memory\\workspaces\\health-api\\sessions\\health-api.md";
  const DEMO_MEMORY_TEXT = "[SESSION MEMORY \u2014 AUTO-GENERATED BACKGROUND]\n\nUpdated: 2026-12-17T13:00:00.000Z\nCurrent goal: Keep the health API healthy.\n\n## User requests\n- Add a health endpoint and test it.\n- Keep the session responsive during long runs.\n\n## Files touched\n- edited: src/server.js\n- edited: test/health.test.js\n\n## Open to-dos\n- Document the health response.\n\n## Model summary\nSession memory keeps recent turns raw and archives older turns into this compact card; the full transcript remains available for exact details.";
  let demoSessionMemory = {
    available: true,
    enabled: true,
    autoCarry: false,
    active: true,
    cardTokens: 420,
    cardActive: true,
    archivedMessages: 3,
    messageCount: 8,
    loadedFromPrevious: false,
    sourceSessionFile: null,
    sourceSessionId: null,
    updatedAt: NOW,
    hasModelSummary: true,
    memoryPath: DEMO_MEMORY_PATH,
    archiveFiles: [CURRENT_SESSION_FILE],
  };
  function demoMemoryInfo() {
    return { ...demoSessionMemory, sessionFile: currentSessionFile, messageCount: currentMessagesArray().length };
  }
  const realFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const clients = new Set();
  const DEMO_THEMES = [{"name":"system","appearance":"dark","palette":{"bg":"#131314","side":"#1b1b1c","panel":"#1a1a1b","panel2":"#202023","card":"#232325","border":"#2c2c30","fg":"#e9e9ec","dim":"#8e8f96","accent":"#6f8ef7","user":"#22262e","err":"#e5737c","ok":"#6fc79a","blue":"#7ba4f7","green":"#6fc79a","yellow":"#d9b45a","violet":"#a79ae0","s0":"#131314","s1":"#1a1a1c","s2":"#1f1f22","s3":"#232325","s4":"#2a2a2e","s5":"#303035","s6":"#36363b","s7":"#3f3f45","s8":"#4a4a50","t0":"#7c7c84","t1":"#8e8f96","t2":"#9b9ca3","t3":"#b9bac1","t4":"#d5d5da","t5":"#e9e9ec","t6":"#ffffff","accent-soft":"#9db0ef","accent-pale":"#c7d2ff","accent-dim":"#4f66c9","accent-bg":"#1b2233","accent-bg2":"#262f45","accent-border":"#2e3a55","violet-soft":"#b8a7e8","violet-pale":"#d8ccff","violet-bg":"#221e2b","violet-border":"#3d3357","green-soft":"#8fe3ad","green-pale":"#b9d9c5","green-bg":"#121a16","green-border":"#2f6b4d","green-bright":"#42c07a","red-soft":"#ff9aab","red-pale":"#ffc2cb","red-bg":"#1b1317","red-border":"#4a3038","red-bright":"#ff6b6b","yellow-soft":"#e3c06a","yellow-pale":"#ffd08a","yellow-bg":"#2a2415","yellow-border":"#4a3d22","orange":"#eda36b","orange-soft":"#f0b88a","orange-bg":"#2a2118","orange-border":"#4a3725","cyan":"#6fd3da","cyan-soft":"#a3e6ea","tool-bg":"#14161c","code-bg":"#131820","code-head":"#171b22","on-accent":"#ffffff","shadow":"rgba(0,0,0,.5)","shadow-soft":"rgba(0,0,0,.35)","overlay":"rgba(0,0,0,.55)","overlay-strong":"rgba(0,0,0,.82)"}},{"name":"crew-catppuccin-latte","appearance":"light","palette":{"bg":"#eceff3","side":"#e9ecf0","panel":"#e7eaef","panel2":"#e5e8ed","card":"#e2e5eb","border":"#d7dae1","fg":"#4c4f69","dim":"#6c6f85","accent":"#8839ef","blue":"#1e66f5","violet":"#40a02b","ok":"#40a02b","green":"#40a02b","err":"#d20f39","yellow":"#fe640b","s0":"#eceff3","s1":"#e9ecf0","s2":"#e6e9ee","s3":"#e4e7ec","s4":"#e2e5ea","s5":"#dee1e7","s6":"#dadde4","s7":"#d4d7de","s8":"#cacdd6","t0":"#9ca0b0","t1":"#6c6f85","t2":"#64677e","t3":"#5a5d76","t4":"#52556f","t5":"#4c4f69","t6":"#35374a","accent-soft":"#7640c7","accent-pale":"#64469f","accent-dim":"#ab79f0","accent-bg":"#e0d9f3","accent-bg2":"#d6c7f2","accent-border":"#c9aff2","violet-soft":"#448441","violet-pale":"#476f50","violet-bg":"#d7e6db","violet-border":"#b5d6b3","green-soft":"#448441","green-pale":"#476f50","green-bg":"#d7e6db","green-border":"#b5d6b3","green-bright":"#40a02b","red-soft":"#a3254a","red-pale":"#823556","red-bg":"#e9d4dd","red-border":"#e4a7b7","red-bright":"#d20f39","yellow-soft":"#c05d2c","yellow-pale":"#935743","yellow-bg":"#eeded7","yellow-border":"#f2c3a9","orange":"#ef461b","orange-soft":"#b64936","orange-bg":"#ecdbd9","orange-border":"#edb9ae","cyan":"#646d8d","cyan-soft":"#5c6380","tool-bg":"#e4e7ec","code-bg":"#e6e9ed","code-head":"#e2e5ea","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.225)","shadow-soft":"rgba(0,0,0,0.1575)","overlay":"rgba(0,0,0,0.24750000000000003)","overlay-strong":"rgba(0,0,0,0.369)","user":"#ccd0da"}},{"name":"crew-catppuccin-mocha","appearance":"dark","palette":{"bg":"#0d0d14","side":"#111118","panel":"#13131b","panel2":"#16161e","card":"#191921","border":"#262731","fg":"#cdd6f4","dim":"#a6adc8","accent":"#cba6f7","blue":"#89b4fa","violet":"#a6e3a1","ok":"#a6e3a1","green":"#a6e3a1","err":"#f38ba8","yellow":"#fab387","s0":"#0d0d14","s1":"#111118","s2":"#14141c","s3":"#17171f","s4":"#191a23","s5":"#1d1e27","s6":"#22232d","s7":"#2a2b36","s8":"#353743","t0":"#6c7086","t1":"#a6adc8","t2":"#b0b7d3","t3":"#bbc4e0","t4":"#c5ceeb","t5":"#cdd6f4","t6":"#dce2f7","accent-soft":"#ccb4f6","accent-pale":"#ccc3f5","accent-dim":"#8970a8","accent-bg":"#241f2f","accent-bg2":"#372f46","accent-border":"#504363","violet-soft":"#b4debe","violet-pale":"#bddbd3","violet-bg":"#1f2725","violet-border":"#3e5141","green-soft":"#b4debe","green-pale":"#bddbd3","green-bg":"#1f2725","green-border":"#3e5141","green-bright":"#a6e3a1","red-soft":"#e6a5c3","red-pale":"#dcb8d6","red-bg":"#291c26","red-border":"#573543","red-bright":"#f38ba8","yellow-soft":"#eabfad","yellow-pale":"#dfc8c8","yellow-bg":"#292122","yellow-border":"#594239","orange":"#f8a593","orange-soft":"#e9b6b5","orange-bg":"#291f23","orange-border":"#583e3d","cyan":"#b9c5cc","cyan-soft":"#c0cbda","tool-bg":"#17171f","code-bg":"#15151d","code-head":"#191a23","on-accent":"#111114","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#181825"}},{"name":"crew-dark","appearance":"dark","palette":{"bg":"#0d1218","side":"#11161c","panel":"#13181e","panel2":"#151b21","card":"#181d24","border":"#252b31","fg":"#c9d1d9","dim":"#8b949e","accent":"#58a6ff","blue":"#1f6feb","violet":"#39d353","ok":"#39d353","green":"#39d353","err":"#ff7b72","yellow":"#e3b341","s0":"#0d1218","s1":"#11161c","s2":"#14191f","s3":"#161c22","s4":"#191e25","s5":"#1d2228","s6":"#22272d","s7":"#292f35","s8":"#343a41","t0":"#484f58","t1":"#8b949e","t2":"#9ba3ad","t3":"#adb6be","t4":"#bdc5cd","t5":"#c9d1d9","t6":"#d9dfe4","accent-soft":"#7ab3f4","accent-pale":"#9cc0e8","accent-dim":"#3e72ae","accent-bg":"#162434","accent-bg2":"#1e334b","accent-border":"#274669","violet-soft":"#6bd282","violet-pale":"#8fd2a3","violet-bg":"#12291f","violet-border":"#1b502b","green-soft":"#6bd282","green-pale":"#8fd2a3","green-bg":"#12291f","green-border":"#1b502b","green-bright":"#39d353","red-soft":"#ec9996","red-pale":"#dfafb0","red-bg":"#2a1f23","red-border":"#5a3435","red-bright":"#ff7b72","yellow-soft":"#dabe76","yellow-pale":"#d3c59c","yellow-bg":"#27251d","yellow-border":"#514625","orange":"#ed9f52","orange-soft":"#e0b181","orange-bg":"#28231f","orange-border":"#553f2b","cyan":"#49bda9","cyan-soft":"#76c4ba","tool-bg":"#161c22","code-bg":"#151a20","code-head":"#191e25","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#161b22"}},{"name":"crew-dracula","appearance":"dark","palette":{"bg":"#272935","side":"#2b2d39","panel":"#2d2f3b","panel2":"#30323e","card":"#343540","border":"#42444e","fg":"#f8f8f2","dim":"#6272a4","accent":"#bd93f9","blue":"#bd93f9","violet":"#50fa7b","ok":"#50fa7b","green":"#50fa7b","err":"#ff5555","yellow":"#ffb86c","s0":"#272935","s1":"#2b2d39","s2":"#2e303c","s3":"#31333e","s4":"#353641","s5":"#393b45","s6":"#3e404a","s7":"#464851","s8":"#53545d","t0":"#44475a","t1":"#6272a4","t2":"#8894b8","t3":"#b5bccf","t4":"#dadde2","t5":"#f8f8f2","t6":"#fafaf6","accent-soft":"#cfb1f7","accent-pale":"#e0d0f5","accent-dim":"#896eb4","accent-bg":"#39364d","accent-bg2":"#484060","accent-border":"#5c4e7a","violet-soft":"#8bf9a5","violet-pale":"#b5f9c2","violet-bg":"#2c423d","violet-border":"#346c4b","green-soft":"#8bf9a5","green-pale":"#b5f9c2","green-bg":"#2c423d","green-border":"#346c4b","green-bright":"#50fa7b","red-soft":"#fd8e8c","red-pale":"#fbb7b3","red-bg":"#412e39","red-border":"#6c373f","red-bright":"#ff5555","yellow-soft":"#fdce9b","yellow-pale":"#fbdebc","yellow-bg":"#413a3c","yellow-border":"#6c5747","orange":"#ff9564","orange-soft":"#fdb896","orange-bg":"#41363b","orange-border":"#6c4c44","cyan":"#87c7ba","cyan-soft":"#afd8ce","tool-bg":"#31333e","code-bg":"#2f313d","code-head":"#353641","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#343746"}},{"name":"crew-gruvbox-dark","appearance":"dark","palette":{"bg":"#161819","side":"#1a1c1c","panel":"#1c1e1e","panel2":"#202120","card":"#232422","border":"#32312d","fg":"#ebdbb2","dim":"#928374","accent":"#83a598","blue":"#83a598","violet":"#b8bb26","ok":"#b8bb26","green":"#b8bb26","err":"#fb4934","yellow":"#fabd2f","s0":"#161819","s1":"#1a1c1c","s2":"#1d1f1e","s3":"#212221","s4":"#242523","s5":"#282926","s6":"#2d2d2a","s7":"#363530","s8":"#434139","t0":"#928374","t1":"#928374","t2":"#a89984","t3":"#c3b396","t4":"#d9c9a6","t5":"#ebdbb2","t6":"#f1e6c9","accent-soft":"#a2b5a0","accent-pale":"#c1c5a8","accent-dim":"#5d746c","accent-bg":"#232928","accent-bg2":"#2e3735","accent-border":"#3c4945","violet-soft":"#cac657","violet-pale":"#d7ce7a","violet-bg":"#292c1b","violet-border":"#4a4c1d","green-soft":"#cac657","green-pale":"#d7ce7a","green-bg":"#292c1b","green-border":"#4a4c1d","green-bright":"#b8bb26","red-soft":"#f57c60","red-pale":"#f1a180","red-bg":"#311e1c","red-border":"#5f2822","red-bright":"#fb4934","yellow-soft":"#f5c85d","yellow-pale":"#f1cf7e","yellow-bg":"#312c1c","yellow-border":"#5f4d20","orange":"#fa9431","orange-soft":"#f5ad5e","orange-bg":"#31271c","orange-border":"#5f4021","cyan":"#9eb05f","cyan-soft":"#b9bf7c","tool-bg":"#212221","code-bg":"#1f201f","code-head":"#242523","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#32302f"}},{"name":"crew-gruvbox-light","appearance":"light","palette":{"bg":"#f0e4c5","side":"#ece1c2","panel":"#ebdfc1","panel2":"#e8dcbf","card":"#e5dabc","border":"#d9ceb2","fg":"#3c3836","dim":"#928374","accent":"#076678","blue":"#076678","violet":"#79740e","ok":"#79740e","green":"#79740e","err":"#cc241d","yellow":"#d79921","s0":"#f0e4c5","s1":"#ece1c2","s2":"#eadec0","s3":"#e7dbbe","s4":"#e4d9bc","s5":"#e1d5b9","s6":"#dcd1b5","s7":"#d5cab0","s8":"#cac0a7","t0":"#a89984","t1":"#928374","t2":"#7d7065","t3":"#635a52","t4":"#4d4742","t5":"#3c3836","t6":"#2a2726","accent-soft":"#175864","accent-pale":"#274a50","accent-dim":"#599293","accent-bg":"#d4d5bc","accent-bg2":"#bdc8b4","accent-border":"#9eb8aa","violet-soft":"#645f1c","violet-pale":"#545026","violet-bg":"#e2d7af","violet-border":"#cac08a","green-soft":"#645f1c","green-pale":"#545026","green-bg":"#e2d7af","green-border":"#cac08a","green-bright":"#79740e","red-soft":"#9a2b26","red-pale":"#76302c","red-bg":"#eccdb1","red-border":"#e4a78f","red-bright":"#cc241d","yellow-soft":"#a17728","yellow-pale":"#7a5f2e","yellow-bg":"#eddbb1","yellow-border":"#e8cc91","orange":"#d37020","orange-soft":"#9e5c28","orange-bg":"#edd6b1","orange-border":"#e7bf90","cyan":"#406d43","cyan-soft":"#3f5a3e","tool-bg":"#e7dbbe","code-bg":"#e9ddbf","code-head":"#e4d9bc","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.225)","shadow-soft":"rgba(0,0,0,0.1575)","overlay":"rgba(0,0,0,0.24750000000000003)","overlay-strong":"rgba(0,0,0,0.369)","user":"#ebdbb2"}},{"name":"crew-nord","appearance":"dark","palette":{"bg":"#2c323e","side":"#2f3541","panel":"#313743","panel2":"#343a46","card":"#363c48","border":"#424854","fg":"#d8dee9","dim":"#4c566a","accent":"#81a1c1","blue":"#81a1c1","violet":"#a3be8c","ok":"#a3be8c","green":"#a3be8c","err":"#bf616a","yellow":"#ebcb8b","s0":"#2c323e","s1":"#2f3541","s2":"#323844","s3":"#353b47","s4":"#373d49","s5":"#3b414d","s6":"#3f4551","s7":"#464c58","s8":"#505662","t0":"#4c566a","t1":"#4c566a","t2":"#6f788a","t3":"#99a1b0","t4":"#bcc3d0","t5":"#d8dee9","t6":"#e4e8f0","accent-soft":"#9bb3cd","accent-pale":"#b5c6d9","accent-dim":"#637a93","accent-bg":"#363f4e","accent-bg2":"#3f4a5b","accent-border":"#4a596c","violet-soft":"#b6c9ad","violet-pale":"#c3d1c4","violet-bg":"#3a4347","violet-border":"#525f57","green-soft":"#b6c9ad","green-pale":"#c3d1c4","green-bg":"#3a4347","green-border":"#525f57","green-bright":"#a3be8c","red-soft":"#c88d96","red-pale":"#ceacb6","red-bg":"#3e3843","red-border":"#5b414c","red-bright":"#bf616a","yellow-soft":"#e4d2ac","yellow-pale":"#e0d6c3","yellow-bg":"#434447","yellow-border":"#696357","orange":"#dca67f","orange-soft":"#dbbaa4","orange-bg":"#414046","orange-border":"#645753","cyan":"#92b0a7","cyan-soft":"#abc0be","tool-bg":"#353b47","code-bg":"#333945","code-head":"#373d49","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#3b4252"}},{"name":"crew-one-dark","appearance":"dark","palette":{"bg":"#14171d","side":"#171a20","panel":"#191c22","panel2":"#1b1e24","card":"#1d2027","border":"#282b32","fg":"#abb2bf","dim":"#5c6370","accent":"#61afef","blue":"#61afef","violet":"#98c379","ok":"#98c379","green":"#98c379","err":"#e06c75","yellow":"#e5c07b","s0":"#14171d","s1":"#171a20","s2":"#191c23","s3":"#1c1f25","s4":"#1e2128","s5":"#21242b","s6":"#25282f","s7":"#2b2e35","s8":"#34383f","t0":"#4b5263","t1":"#5c6370","t2":"#707784","t3":"#878e9b","t4":"#9ba2af","t5":"#abb2bf","t6":"#c4c9d2","accent-soft":"#77b0e1","accent-pale":"#8db1d2","accent-dim":"#467aa6","accent-bg":"#1d2936","accent-bg2":"#25384b","accent-border":"#2f4c67","violet-soft":"#9fbd92","violet-pale":"#a3b9a3","violet-bg":"#242c28","violet-border":"#3e4e3a","green-soft":"#9fbd92","green-pale":"#a3b9a3","green-bg":"#242c28","green-border":"#3e4e3a","green-bright":"#98c379","red-soft":"#cd858f","red-pale":"#c096a1","red-bg":"#2c2128","red-border":"#553239","red-bright":"#e06c75","yellow-soft":"#d1bb93","yellow-pale":"#c2b8a4","yellow-bg":"#2d2b28","yellow-border":"#574d3b","orange":"#e3a379","orange-soft":"#cfa892","orange-bg":"#2d2828","orange-border":"#56443a","cyan":"#7db9b4","cyan-soft":"#8db7b8","tool-bg":"#1c1f25","code-bg":"#1a1d23","code-head":"#1e2128","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#21252b"}},{"name":"crew-solarized-dark","appearance":"dark","palette":{"bg":"#002930","side":"#032b32","panel":"#042d33","panel2":"#072e35","card":"#093037","border":"#13393f","fg":"#93a1a1","dim":"#657b83","accent":"#268bd2","blue":"#268bd2","violet":"#859900","ok":"#859900","green":"#859900","err":"#dc322f","yellow":"#b58900","s0":"#002930","s1":"#032b32","s2":"#052d34","s3":"#072f36","s4":"#0a3137","s5":"#0c333a","s6":"#10363c","s7":"#163b41","s8":"#1f4248","t0":"#586e75","t1":"#657b83","t2":"#71858b","t3":"#7e9094","t4":"#8a999b","t5":"#93a1a1","t6":"#b3bdbd","accent-soft":"#4792c3","accent-pale":"#6798b5","accent-dim":"#196999","accent-bg":"#053543","accent-bg2":"#083f54","accent-border":"#0d4b69","violet-soft":"#8a9c38","violet-pale":"#8d9e61","violet-bg":"#10362a","violet-border":"#2b4d21","green-soft":"#8a9c38","green-pale":"#8d9e61","green-bg":"#10362a","green-border":"#2b4d21","green-bright":"#859900","red-soft":"#c25957","red-pale":"#b07573","red-bg":"#1a2a30","red-border":"#462c30","red-bright":"#dc322f","yellow-soft":"#a99138","yellow-pale":"#a19761","yellow-bg":"#16352a","yellow-border":"#3a4821","orange":"#c36b10","orange-soft":"#b27e43","orange-bg":"#17312c","orange-border":"#3e3e26","cyan":"#569269","cyan-soft":"#6b977d","tool-bg":"#072f36","code-bg":"#062e35","code-head":"#0a3137","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#073642"}},{"name":"crew-solarized-light","appearance":"light","palette":{"bg":"#f2eee0","side":"#efebde","panel":"#edeadd","panel2":"#ebe8db","card":"#e9e6da","border":"#deddd2","fg":"#586e75","dim":"#93a1a1","accent":"#268bd2","blue":"#268bd2","violet":"#859900","ok":"#859900","green":"#859900","err":"#dc322f","yellow":"#b58900","s0":"#f2eee0","s1":"#efebde","s2":"#edeadc","s3":"#eae8db","s4":"#e8e6d9","s5":"#e5e3d7","s6":"#e1e0d4","s7":"#dbdbd0","s8":"#d2d3ca","t0":"#93a1a1","t1":"#93a1a1","t2":"#849496","t3":"#738589","t4":"#64787e","t5":"#586e75","t6":"#3e4d52","accent-soft":"#3582b6","accent-pale":"#447a9a","accent-dim":"#6daed7","accent-bg":"#dae2de","accent-bg2":"#c5d8dd","accent-border":"#abcbdb","violet-soft":"#758a29","violet-pale":"#6a7f46","violet-bg":"#e5e4c5","violet-border":"#cfd398","green-soft":"#758a29","green-pale":"#6a7f46","green-bg":"#e5e4c5","green-border":"#cfd398","green-bright":"#859900","red-soft":"#ae4748","red-pale":"#8d5659","red-bg":"#efd7cb","red-border":"#ebb2a7","red-bright":"#dc322f","yellow-soft":"#948029","yellow-pale":"#7d7946","yellow-bg":"#ebe2c5","yellow-border":"#dece98","orange":"#c36b10","orange-soft":"#9e6c33","orange-bg":"#ecdec7","orange-border":"#e3c49d","cyan":"#569269","cyan-soft":"#57856d","tool-bg":"#eae8db","code-bg":"#ece9dc","code-head":"#e8e6d9","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.225)","shadow-soft":"rgba(0,0,0,0.1575)","overlay":"rgba(0,0,0,0.24750000000000003)","overlay-strong":"rgba(0,0,0,0.369)","user":"#eee8d5"}},{"name":"crew-tokyo-night","appearance":"dark","palette":{"bg":"#111117","side":"#15151b","panel":"#16171e","panel2":"#191921","card":"#1c1c24","border":"#282934","fg":"#c0caf5","dim":"#737aa2","accent":"#7aa2f7","blue":"#7aa2f7","violet":"#9ece6a","ok":"#9ece6a","green":"#9ece6a","err":"#f7768e","yellow":"#e0af68","s0":"#111117","s1":"#15151b","s2":"#17171f","s3":"#1a1a22","s4":"#1c1d25","s5":"#20212a","s6":"#24252f","s7":"#2b2d38","s8":"#363846","t0":"#565f89","t1":"#737aa2","t2":"#868eb7","t3":"#9da6d0","t4":"#b1bae4","t5":"#c0caf5","t6":"#d3daf8","accent-soft":"#8faef6","accent-pale":"#a4baf6","accent-dim":"#556fa9","accent-bg":"#1e2232","accent-bg2":"#283148","accent-border":"#364465","violet-soft":"#aacd9b","violet-pale":"#b2ccbd","violet-bg":"#222821","violet-border":"#3e4d32","green-soft":"#aacd9b","green-pale":"#b2ccbd","green-bg":"#222821","green-border":"#3e4d32","green-bright":"#9ece6a","red-soft":"#e493b2","red-pale":"#d6a8cc","red-bg":"#2d1d25","red-border":"#5b313d","red-bright":"#f7768e","yellow-soft":"#d5b899","yellow-pale":"#cdbfbd","yellow-bg":"#2a2421","yellow-border":"#534431","orange":"#e89b75","orange-soft":"#daaba2","orange-bg":"#2b2222","orange-border":"#563d35","cyan":"#8cb8b1","cyan-soft":"#9ebec9","tool-bg":"#1a1a22","code-bg":"#181820","code-head":"#1c1d25","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#1f2335"}},{"name":"dark","appearance":"dark","palette":{"bg":"#272a2c","side":"#2b2e30","panel":"#2c2f31","panel2":"#2f3234","card":"#323537","border":"#3f4244","fg":"#dee0e1","dim":"#9da5a9","accent":"#a798d7","blue":"#69add0","violet":"#a798d7","ok":"#68b78d","green":"#68b78d","err":"#ea7f81","yellow":"#cd9a22","s0":"#272a2c","s1":"#2b2e30","s2":"#2d3032","s3":"#303335","s4":"#333638","s5":"#37393b","s6":"#3b3e40","s7":"#424547","s8":"#4d5052","t0":"#7e888e","t1":"#9da5a9","t2":"#adb4b7","t3":"#c1c5c8","t4":"#d1d4d6","t5":"#dee0e1","t6":"#e8e9ea","accent-soft":"#b8aeda","accent-pale":"#c8c3dd","accent-dim":"#7a729b","accent-bg":"#363741","accent-bg2":"#434252","accent-border":"#545168","violet-soft":"#bab1db","violet-pale":"#c8c3dd","violet-bg":"#363741","violet-border":"#504d63","green-soft":"#91c5aa","green-pale":"#afd0bf","green-bg":"#2f3b38","green-border":"#3c574b","green-bright":"#68b78d","red-soft":"#e6a1a3","red-pale":"#e3b9bb","red-bg":"#3e3436","red-border":"#654547","red-bright":"#ea7f81","yellow-soft":"#d3b365","yellow-pale":"#d7c495","yellow-bg":"#3b372b","yellow-border":"#5c4e29","orange":"#d79143","orange-soft":"#d9ad7a","orange-bg":"#3c362f","orange-border":"#5f4b33","cyan":"#88a8b2","cyan-soft":"#a6bcc2","tool-bg":"#303335","code-bg":"#2e3133","code-head":"#333638","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.5)","shadow-soft":"rgba(0,0,0,0.35)","overlay":"rgba(0,0,0,0.55)","overlay-strong":"rgba(0,0,0,0.82)","user":"#213b49"}},{"name":"light","appearance":"light","palette":{"bg":"#ebecec","side":"#e7e9e9","panel":"#e6e7e7","panel2":"#e3e4e4","card":"#e0e2e2","border":"#d4d6d6","fg":"#3b3f41","dim":"#677176","accent":"#7459b4","blue":"#2f7899","violet":"#7459b4","ok":"#337e58","green":"#337e58","err":"#c8253d","yellow":"#8f6802","s0":"#ebecec","s1":"#e7e9e9","s2":"#e5e6e6","s3":"#e2e3e3","s4":"#e0e1e1","s5":"#dcdddd","s6":"#d8d9d9","s7":"#d1d2d2","s8":"#c6c8c8","t0":"#879095","t1":"#677176","t2":"#5c6569","t3":"#4f5659","t4":"#44494c","t5":"#3b3f41","t6":"#292c2e","accent-soft":"#635192","accent-pale":"#52496f","accent-dim":"#9e8cc8","accent-bg":"#dddae5","accent-bg2":"#d1cce0","accent-border":"#c1b9d8","violet-soft":"#60508c","violet-pale":"#52496f","violet-bg":"#dddae5","violet-border":"#c5bdda","green-soft":"#366850","green-pale":"#38584a","green-bg":"#d5dfda","green-border":"#b0c9bd","green-bright":"#337e58","red-soft":"#972e3e","red-pale":"#73353f","red-bg":"#e7d4d7","red-border":"#e0acb4","red-bright":"#c8253d","yellow-soft":"#725a18","yellow-pale":"#5d4f28","yellow-bg":"#e0dcd0","yellow-border":"#cec2a1","orange":"#a35117","orange-soft":"#7f4b26","orange-bg":"#e2d9d2","orange-border":"#d4baa8","cyan":"#546c86","cyan-soft":"#4b5c6e","tool-bg":"#e2e3e3","code-bg":"#e4e5e5","code-head":"#e0e1e1","on-accent":"#ffffff","shadow":"rgba(0,0,0,0.225)","shadow-soft":"rgba(0,0,0,0.1575)","overlay":"rgba(0,0,0,0.24750000000000003)","overlay-strong":"rgba(0,0,0,0.369)","user":"#dfe7ec"}}];
  let demoThemeName = "system";
  function demoTheme() {
    return DEMO_THEMES.find((t) => t.name === demoThemeName) || DEMO_THEMES[0];
  }

  // Seeded pi-crew runs for the live demo's teamwork panel.
  let demoCrewRuns = [
    {
      runId: "run-demo-fast-fix",
      team: "fast-fix",
      workflow: "fast-fix",
      status: "completed",
      createdAt: new Date(NOW - 7 * 60000).toISOString(),
      goal: "Add a /health endpoint with a test and a README note",
      tasks: [
        { id: "t1", stepId: "01_explore", title: "Map the API routes and test setup", status: "completed", startedAt: new Date(NOW - 7 * 60000).toISOString(), endedAt: new Date(NOW - 7 * 60000 + 12000).toISOString() },
        { id: "t2", stepId: "02_execute", title: "Add the /health handler and a test", status: "completed", startedAt: new Date(NOW - 7 * 60000 + 12000).toISOString(), endedAt: new Date(NOW - 7 * 60000 + 69000).toISOString() },
        { id: "t3", stepId: "03_verify", title: "Run the tests and confirm 200 OK", status: "completed", startedAt: new Date(NOW - 7 * 60000 + 69000).toISOString(), endedAt: new Date(NOW - 7 * 60000 + 118000).toISOString() },
      ],
      agents: [{ taskId: "t1", model: "qwen3-coder-30b" }, { taskId: "t2", model: "qwen3-coder-30b" }, { taskId: "t3", model: "qwen3-coder-30b" }],
      summary: "Implemented GET /health returning { status: \"ok\" } with 200, added a route test, and documented the endpoint in the README.",
    },
    {
      runId: "run-demo-review",
      team: "review",
      workflow: "review",
      status: "completed",
      createdAt: new Date(NOW - 25 * 60000).toISOString(),
      goal: "Review the new route for edge cases",
      tasks: [
        { id: "t1", stepId: "01_review", title: "Check status codes, errors and tests", status: "completed", startedAt: new Date(NOW - 25 * 60000).toISOString(), endedAt: new Date(NOW - 20 * 60000).toISOString() },
      ],
      agents: [{ taskId: "t1", model: "deepseek-r1-32b" }],
      summary: "No blocking issues. Suggested a 204 check for unknown methods.",
    },
  ];

  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
  function uid(prefix) { return prefix + "_" + Math.random().toString(36).slice(2, 9); }
  // Seeded scheduled automation tasks for the live demo's Automation tasks page.
  const demoAutomations = [
    {
      id: "auto_demo_daily", name: "Daily brief",
      instruction: "Review recent changes in the workspace and list what needs follow-up, with what to do first today. Keep the brief short.",
      workspace: WORKSPACE_PATH, sessionMode: "reuse", sessionId: "automation-auto_demo_daily",
      repeat: "weekdays", date: "", time: "09:00", weekday: 1, timezone: "America/Chicago",
      status: "enabled", createdAt: NOW - 4 * 86400000, updatedAt: NOW - 3600000,
      nextRunAt: NOW + 18 * 3600000, lastRunAt: NOW - 22 * 3600000,
      lastStatus: "ok", lastError: "", lastDurationMs: 38000, runCount: 5, running: false,
    },
    {
      id: "auto_demo_weekly", name: "Weekly review",
      instruction: "Review what I did in the workspace this week and list what is still unfinished and what to do first next week; when the workspace is a code repository, look only at my commits this week and the pull requests I opened that were merged this week or are still open. Summarize here only; do not change files in the workspace.",
      workspace: WORKSPACE_PATH, sessionMode: "reuse", sessionId: "automation-auto_demo_weekly",
      repeat: "weekly", date: "", time: "16:00", weekday: 5, timezone: "America/Chicago",
      status: "enabled", createdAt: NOW - 10 * 86400000, updatedAt: NOW - 7200000,
      nextRunAt: NOW + 3 * 86400000, lastRunAt: NOW - 7 * 86400000,
      lastStatus: "ok", lastError: "", lastDurationMs: 92000, runCount: 2, running: false,
    },
  ];
  function demoNextRun(rec) {
    if (rec.repeat === "once") {
      const t = Date.parse((rec.date || "") + "T" + (rec.time || "09:00"));
      return Number.isFinite(t) && t > Date.now() ? t : Date.now() + 3600000;
    }
    return Date.now() + 24 * 3600000;
  }
  function demoAutomationsPayload() { return demoAutomations.map((t) => ({ ...t })); }
  function broadcastAutomations() { broadcast({ type: "automations_changed", automations: demoAutomationsPayload() }); }

  // Seeded team templates (saved pi-crew team prompts + workspaces).
  let demoTeamTemplates = [
    {
      id: "team_demo_review", name: "Code review team",
      description: "Review the current changes for bugs, edge cases and missing tests.",
      workspace: WORKSPACE_PATH,
      prompt: "Act as Team Lead and bring the reviewer and test-engineer teammates online. Review the current changes in this workspace for correctness, edge cases and missing tests, then summarize the findings with file references.",
      createdAt: NOW - 2 * 86400000, updatedAt: NOW - 3600000,
    },
    {
      id: "team_demo_fix", name: "Fast fix team",
      description: "Investigate a bug, implement the fix and verify it with tests.",
      workspace: WORKSPACE_PATH,
      prompt: "Act as Team Lead and bring the explorer, executor and verifier teammates online. Find the cause of the failing behavior in this workspace, implement a focused fix, and verify it with the project's tests.",
      createdAt: NOW - 5 * 86400000, updatedAt: NOW - 7200000,
    },
  ];
  function publicDemoTeamTemplates() {
    return demoTeamTemplates.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((t) => ({ ...t }));
  }
  function broadcastDemoTeamTemplates() {
    broadcast({ type: "team_templates_changed", templates: publicDemoTeamTemplates() });
  }
  function broadcast(ev) {
    const data = JSON.stringify(ev);
    for (const client of [...clients]) {
      try { client._dispatch(data); } catch (err) { console.error("demo SSE error", err); }
    }
  }
  function respond(command, data, success = true) {
    broadcast({ type: "response", command, success, data });
  }
  function respondLater(command, data, ms = 160, success = true) {
    setTimeout(() => respond(command, data, success), ms);
  }
  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
  function textResponse(body, type = "text/plain") {
    return new Response(body, { status: 200, headers: { "content-type": type + "; charset=utf-8" } });
  }

  // ---------------------------------------------------------------------------
  // Fake EventSource. The real UI opens one /events connection and routes all
  // state through it; we dispatch the same JSON event shape locally.
  // ---------------------------------------------------------------------------
  class DemoEventSource {
    constructor(url) {
      this.url = String(url);
      this.readyState = 0;
      this.listeners = { message: [], open: [], error: [] };
      this.onmessage = null;
      this.onopen = null;
      this.onerror = null;
      clients.add(this);
      setTimeout(() => {
        if (this.readyState === 2) return;
        this.readyState = 1;
        const ev = { type: "open", target: this };
        try { if (typeof this.onopen === "function") this.onopen(ev); } catch (err) { console.error("demo open error", err); }
        for (const fn of this.listeners.open.slice()) {
          try { fn.call(this, ev); } catch (err) { console.error("demo open listener error", err); }
        }
      }, 10);
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners[type];
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    _dispatch(data) {
      if (this.readyState === 2) return;
      const ev = { type: "message", data, target: this };
      try { if (typeof this.onmessage === "function") this.onmessage(ev); } catch (err) { console.error("demo message error", err); }
      for (const fn of (this.listeners.message || []).slice()) {
        try { fn.call(this, ev); } catch (err) { console.error("demo message listener error", err); }
      }
    }
    close() {
      this.readyState = 2;
      clients.delete(this);
    }
  }

  // ---------------------------------------------------------------------------
  // Sample sessions and conversation history
  // ---------------------------------------------------------------------------
  const workspaces = [
    { name: "health-api", path: WORKSPACE_PATH },
    { name: "docs-site", path: "C:\\Users\\demo\\projects\\docs-site" },
  ];
  const sessions = [
    {
      file: CURRENT_SESSION_FILE,
      cwd: WORKSPACE_PATH,
      mtime: NOW - 60000,
      size: 4210,
      count: 2,
      firstUser: "Add a /health endpoint to the Express server and run the tests in the background.",
      name: "Add /health endpoint",
    },
    {
      file: "C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T10-20-00Z_settings.jsonl",
      cwd: WORKSPACE_PATH,
      mtime: NOW - 3 * 3600000,
      size: 2860,
      count: 2,
      firstUser: "Add a custom model provider form to Settings.",
      name: "Polish the Settings dialog",
    },
    {
      file: "C:\\Users\\demo\\.pi\\sessions\\docs-site\\2026-12-14T18-05-00Z_demo.jsonl",
      cwd: "C:\\Users\\demo\\projects\\docs-site",
      mtime: NOW - 24 * 3600000,
      size: 3100,
      count: 2,
      firstUser: "Write a live demo page for the website.",
      name: "Live demo copy",
    },
  ];
  let currentSessionFile = CURRENT_SESSION_FILE;
  const messagesBySession = new Map();
  messagesBySession.set(CURRENT_SESSION_FILE, [
    {
      id: "hist-user-1",
      role: "user",
      content: "Add a /health endpoint to the Express server and run the tests in the background.",
      ts: NOW - 260000,
    },
    {
      id: "hist-assistant-1",
      role: "assistant",
      ts: NOW - 245000,
      content: [
        { type: "thinking", thinking: "I'll add a small GET /health route and start the test suite in a background job." },
        {
          type: "text",
          text: "I added a `GET /health` route to `src/server.js` and started the test suite in the background.\n\nOpen **Environment → Background jobs** to watch the tests or stop the dev server. You can also try **Settings → Models** to add an API key or a custom provider.",
        },
      ],
    },
  ]);
  messagesBySession.set("C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T10-20-00Z_settings.jsonl", [
    { id: "settings-user-1", role: "user", content: "Add a custom model provider form to Settings.", ts: NOW - 3 * 3600000 },
    {
      id: "settings-assistant-1",
      role: "assistant",
      ts: NOW - 3 * 3600000 + 20000,
      content: [{ type: "text", text: "The provider form is ready. It has **Third-party model provider** and **Custom model API** tabs, model rows with context/token/input/reasoning controls and a **Fetch available models** action. Open **Settings → Models** in this demo to try it." }],
    },
  ]);
  messagesBySession.set("C:\\Users\\demo\\.pi\\sessions\\docs-site\\2026-12-14T18-05-00Z_demo.jsonl", [
    { id: "docs-user-1", role: "user", content: "Write a live demo page for the website.", ts: NOW - 24 * 3600000 },
    {
      id: "docs-assistant-1",
      role: "assistant",
      ts: NOW - 24 * 3600000 + 30000,
      content: [{ type: "text", text: "The live demo wraps the real Appello Harness web UI with a small in-browser bridge shim. Nothing is sent to a server, so users can try the chat, model menu, Settings, and background jobs before installing." }],
    },
  ]);
  function currentMessages() { return messagesBySession.get(currentSessionFile) || []; }
  function sessionByFile(file) { return sessions.find((s) => s.file === file) || null; }
  function currentSession() { return sessionByFile(currentSessionFile) || sessions[0]; }
  function sessionsForApi() {
    return sessions.map((s) => {
      const msgs = messagesBySession.get(s.file) || [];
      return { ...s, current: s.file === currentSessionFile, count: msgs.length, size: 2048 + msgs.length * 300, mtime: s.mtime };
    });
  }
  function normPath(p) { return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(); }
  function syncSessionChrome() {
    const s = currentSession();
    if (!s) return;
    const label = s.name || s.firstUser || "New Session";
    const title = document.getElementById("sessTitle");
    if (title) { title.textContent = label; title.title = label; }
    const chip = document.getElementById("chipSession");
    if (chip) {
      const ws = workspaces.find((w) => normPath(w.path) === normPath(s.cwd));
      const clean = String(s.cwd || "").replace(/[\\/]+$/, "");
      chip.textContent = (ws && ws.name) || clean.split(/[\\/]/).filter(Boolean).pop() || "current workspace";
    }
  }

  let messageSeq = 100;
  function appendMessage(msg) {
    const list = messagesBySession.get(currentSessionFile);
    if (!list) return msg;
    list.push(msg);
    const s = currentSession();
    if (s) s.mtime = Date.now();
    return msg;
  }
  function cleanDemoPrompt(text) {
    let t = String(text || "");
    t = t.replace(/^Agent teamwork is on[^\n]*\n\n/, "");
    t = t.replace(/^Plan mode: work out the steps first and do not change anything yet\. Task: /, "");
    t = t.replace(/^Ongoing goal: [\s\S]*?\n\n/, "");
    return t;
  }

  // ---------------------------------------------------------------------------
  // Background jobs
  // ---------------------------------------------------------------------------
  const jobs = new Map();
  let jobSeq = 0;
  const compactThresholdState = { defaultThreshold: 85, modelThresholds: {}, min: 15, max: 98 };
  function publicJob(j) { return { ...j }; }
  function createJob(spec) {
    const job = {
      id: spec.id || ("job_demo_" + (++jobSeq)),
      command: spec.command,
      cwd: spec.cwd || WORKSPACE_PATH,
      shell: spec.shell || "bash",
      startedAt: spec.startedAt || Date.now(),
      status: spec.status || "running",
      code: spec.code == null ? null : spec.code,
      endedAt: spec.endedAt || null,
      output: spec.output || "",
      truncated: false,
      sessionFile: spec.sessionFile || null,
    };
    jobs.set(job.id, job);
    return job;
  }
  function jobRunning(job) { return !!job && job.status === "running"; }
  function emitJobOutput(job, chunk) {
    if (!jobRunning(job)) return;
    job.output += chunk;
    broadcast({ type: "job_output", id: job.id, chunk });
  }
  function emitJobExit(job, status, code) {
    if (!job || job.endedAt) return;
    job.status = status;
    job.code = code == null ? null : code;
    job.endedAt = Date.now();
    broadcast({ type: "job_exited", id: job.id, code: job.code, status, endedAt: job.endedAt, output: job.output, sessionFile: job.sessionFile });
  }
  async function simulateNewJob(job) {
    await sleep(350);
    if (!jobRunning(job)) return;
    emitJobOutput(job, "$ " + job.command + "\n");
    const isLongRunning = /\b(npm|pnpm|yarn)\s+(run\s+)?(dev|serve|watch)\b/i.test(job.command)
      || /\bhttp\.server\b/i.test(job.command)
      || /(^|\s)(vite|webpack|nodemon)(\s|$)/i.test(job.command);
    if (isLongRunning) {
      await sleep(450);
      if (!jobRunning(job)) return;
      emitJobOutput(job, "ready - simulated server is listening (demo)\n");
      return;
    }
    await sleep(650);
    if (!jobRunning(job)) return;
    if (/\b(fail|error|broken)\b/i.test(job.command)) {
      emitJobOutput(job, "demo: simulated failure\n");
      emitJobExit(job, "exited", 1);
      return;
    }
    emitJobOutput(job, "working...\n");
    await sleep(1000);
    if (!jobRunning(job)) return;
    emitJobOutput(job, "done.\n");
    emitJobExit(job, "exited", 0);
  }
  function startJob(command, cwd) {
    const job = createJob({ command, cwd: cwd || WORKSPACE_PATH, status: "running", startedAt: Date.now(), sessionFile: currentSessionFile });
    broadcast({ type: "job_started", job: publicJob(job) });
    void simulateNewJob(job);
    return job;
  }
  function seedJobs() {
    createJob({
      id: "job_dev_server",
      command: "npm run dev -- --port 4173",
      status: "running",
      startedAt: NOW - 80000,
      output: "VITE v6.0.0 ready in 412 ms\nLocal: http://localhost:4173/\n",
      sessionFile: CURRENT_SESSION_FILE,
    });
    createJob({
      id: "job_tests",
      command: "npm test -- --watch=false",
      status: "running",
      startedAt: NOW - 16000,
      output: "> health-api@1.2.0 test\n> node --test\n\n✔ GET /health returns 200 { ok: true }\n",
      sessionFile: CURRENT_SESSION_FILE,
    });
    createJob({
      id: "job_docs_build",
      command: "npm run docs:build",
      status: "exited",
      code: 0,
      startedAt: NOW - 620000,
      endedAt: NOW - 590000,
      output: "vite v6.0.0 building for production...\n✓ built in 3.42s\n",
      sessionFile: sessions[2] && sessions[2].file,
    });
    void (async () => {
      await sleep(6500);
      const j = jobs.get("job_tests");
      if (!jobRunning(j)) return;
      emitJobOutput(j, "✔ returns uptime field\n✔ 404 for unknown routes\n");
      await sleep(2500);
      const j2 = jobs.get("job_tests");
      if (!jobRunning(j2)) return;
      emitJobOutput(j2, "\n# tests 3\n# pass 3\n# duration_ms 1482\n");
      await sleep(400);
      emitJobExit(jobs.get("job_tests"), "exited", 0);
    })();
  }

  // ---------------------------------------------------------------------------
  // Model providers, settings and model registry simulation
  // ---------------------------------------------------------------------------
  function model(id, name, ctx, max, input, reasoning) {
    return { id, name, contextWindow: ctx, maxTokens: max, input: input || ["text"], reasoning: !!reasoning };
  }
  const providers = [
    {
      id: "deepseek", name: "DeepSeek", envConfigured: true, envSource: "environment", envLabel: "DEEPSEEK_API_KEY",
      storedAuth: "", custom: false, baseUrl: "https://api.deepseek.com", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("deepseek-flash", "DeepSeek V4.1 Flash", 1000000, 128000, ["text"], true),
        model("deepseek-reasoner", "DeepSeek R1", 128000, 65536, ["text"], true),
      ],
    },
    {
      id: "ollama", name: "Ollama (local)", envConfigured: true, envSource: "models_json_key", envLabel: "",
      storedAuth: "", custom: true, baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [
        { ...model("qwen4-35b-a3b-uncensored", "Qwen4 35B-A3B Uncensored", 65536, 32000, ["text", "image"], true), api: "", baseUrl: "" },
        { ...model("qwen38-uncensored:latest", "Qwen3.8-27B Uncensored", 65536, 16384, ["text"], true), api: "", baseUrl: "" },
      ],
      catalogModels: [],
    },
    {
      id: "openai", name: "OpenAI", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.openai.com/v1", api: "openai-responses",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("gpt-5", "GPT-5", 400000, 128000, ["text", "image"], true),
        model("gpt-5-mini", "GPT-5 mini", 400000, 128000, ["text", "image"], true),
      ],
    },
    {
      id: "anthropic", name: "Anthropic", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.anthropic.com", api: "anthropic-messages",
      supportsApiKey: true, supportsOAuth: true, configModels: [],
      catalogModels: [
        model("claude-sonnet-4-5", "Claude Sonnet 4.5", 200000, 64000, ["text", "image"], true),
        model("claude-haiku-4-5", "Claude Haiku 4.5", 200000, 32000, ["text", "image"], true),
      ],
    },
    {
      id: "google", name: "Google", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://generativelanguage.googleapis.com/v1beta", api: "google-generative-ai",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("gemini-2.5-pro", "Gemini 2.5 Pro", 1000000, 65536, ["text", "image"], true),
        model("gemini-2.5-flash", "Gemini 2.5 Flash", 1000000, 65536, ["text", "image"], true),
      ],
    },
    {
      id: "xai", name: "xAI", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.x.ai/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("grok-4", "Grok 4", 256000, 64000, ["text", "image"], true),
        model("grok-4-fast", "Grok 4 Fast", 256000, 64000, ["text", "image"], true),
      ],
    },
    {
      id: "groq", name: "Groq", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.groq.com/openai/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("llama-4-scout", "Llama 4 Scout", 131072, 32768, ["text"], false),
        model("llama-4-maverick", "Llama 4 Maverick", 131072, 32768, ["text", "image"], false),
      ],
    },
  ];
  function providerById(id) { return providers.find((p) => p.id === id) || null; }
  function providerConfigured(p) { return !!(p && (p.envConfigured || p.storedAuth === "api_key")); }
  function effectiveModels(p) {
    const byId = new Map();
    for (const m of p.catalogModels || []) byId.set(m.id, m);
    for (const m of p.configModels || []) byId.set(m.id, m);
    return [...byId.values()];
  }
  function publicProvider(p) {
    const configured = providerConfigured(p);
    return {
      id: p.id,
      name: p.name,
      configured,
      authSource: p.storedAuth === "api_key" ? "stored" : (configured ? (p.envSource || "") : ""),
      authLabel: p.storedAuth === "api_key" ? "API key" : (configured ? (p.envLabel || "") : ""),
      storedAuth: p.storedAuth || "",
      custom: !!p.custom,
      baseUrl: p.baseUrl || "",
      api: p.api || "",
      hasConfigApiKey: p.storedAuth === "api_key",
      hidden: !!p.hidden,
      supportsApiKey: p.supportsApiKey !== false,
      supportsOAuth: !!p.supportsOAuth,
      modelCount: effectiveModels(p).length,
      configModels: (p.configModels || []).map((m) => ({ ...m, api: m.api || "", baseUrl: m.baseUrl || "" })),
    };
  }
  function normalizeConfiguredModel(m) {
    const id = String((m && m.id) || "").trim();
    if (!id) return null;
    const input = Array.isArray(m.input) ? m.input.filter((x) => x === "text" || x === "image") : ["text"];
    if (!input.includes("text")) input.unshift("text");
    return {
      id,
      name: String(m.name || id).trim() || id,
      reasoning: !!m.reasoning,
      input,
      contextWindow: Number(m.contextWindow) > 0 ? Math.round(Number(m.contextWindow)) : 128000,
      maxTokens: Number(m.maxTokens) > 0 ? Math.round(Number(m.maxTokens)) : 16384,
      api: "",
      baseUrl: "",
    };
  }
  function availableModels() {
    const out = [];
    for (const p of providers) {
      if (p.hidden) continue;
      if (!providerConfigured(p)) continue;
      for (const m of effectiveModels(p)) {
        out.push({
          provider: p.id,
          providerName: p.name,
          id: m.id,
          name: m.name,
          reasoning: !!m.reasoning,
          input: m.input || ["text"],
          contextWindow: m.contextWindow || 128000,
        });
      }
    }
    return out;
  }
  function settingsObject() {
    return {
      defaultProvider: state.model.provider,
      defaultModel: state.model.id,
      theme: demoThemeName,
      packages: state.teamwork
        ? ["npm:pi-crew", "npm:pi-dev-team", "npm:pi-auto-compact"]
        : ["npm:pi-auto-compact"],
    };
  }
  function settingsSnapshot() {
    return {
      ok: true,
      providers: providers.map(publicProvider),
      currentModel: { ...state.model },
      agentDir: AGENT_DIR,
      paths: {
        models: AGENT_DIR + "\\models.json",
        auth: AGENT_DIR + "\\auth.json",
        settings: AGENT_DIR + "\\settings.json",
      },
      errors: { models: "", auth: "" },
      settings: settingsObject(),
    };
  }
  function modelDefinition(providerId, modelId) {
    const p = providerById(providerId);
    if (!p) return null;
    return effectiveModels(p).find((m) => m.id === modelId) || null;
  }
  function syncUsageContext() {
    const def = modelDefinition(state.model.provider, state.model.id);
    if (def && def.contextWindow) {
      state.usage.contextWindow = def.contextWindow;
    }
  }
  function refreshModelSelection(providerId, modelId) {
    const p = providerById(providerId);
    const m = p ? effectiveModels(p).find((x) => x.id === modelId) : null;
    if (!p || !m) return false;
    state.model = { id: m.id, name: m.name, provider: p.id };
    syncUsageContext();
    broadcast({ type: "model_select", model: { ...state.model } });
    return true;
  }
  function saveProvider(rec) {
    const id = String(rec.providerId || rec.id || "").trim();
    if (!id) { respondLater("save_provider", { ok: false, error: "Provider ID is required." }); return; }
    let p = providerById(id);
    const custom = !!rec.custom;
    if (!p) {
      p = {
        id, name: id, envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
        custom, baseUrl: "", api: "openai-completions", supportsApiKey: true, supportsOAuth: false,
        configModels: [], catalogModels: [],
      };
      providers.push(p);
    }
    p.hidden = false;
    if (custom) {
      p.custom = true;
      p.name = String(rec.name || "").trim() || p.name || id;
      p.baseUrl = String(rec.baseUrl || "").trim();
      p.api = String(rec.api || p.api || "openai-completions");
      p.supportsApiKey = true;
      p.supportsOAuth = false;
      p.configModels = Array.isArray(rec.models) ? rec.models.map(normalizeConfiguredModel).filter(Boolean) : [];
    } else if (Array.isArray(rec.models)) {
      p.configModels = rec.models.map(normalizeConfiguredModel).filter(Boolean);
    }
    if (rec.apiKey && String(rec.apiKey).trim()) p.storedAuth = "api_key";
    if (rec.clearApiKey) p.storedAuth = "";
    if (state.model.provider === id) {
      const m = effectiveModels(p).find((x) => x.id === state.model.id);
      if (m) state.model.name = m.name;
    }
    respondLater("save_provider", { ok: true, providerId: id }, 280);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 280);
  }
  function setApiKey(rec) {
    const id = String(rec.providerId || "").trim();
    const p = providerById(id);
    if (!p) { respondLater("set_api_key", { ok: false, error: "Unknown provider." }); return; }
    if (rec.clear) {
      p.storedAuth = "";
    } else {
      const key = String(rec.apiKey || "").trim();
      if (!key) { respondLater("set_api_key", { ok: false, error: "API key is required." }); return; }
      p.storedAuth = "api_key";
    }
    respondLater("set_api_key", { ok: true, providerId: id, cleared: !!rec.clear }, 220);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 220);
  }
  function deleteProvider(rec) {
    const id = String(rec.providerId || "").trim();
    const p = providerById(id);
    if (!p) { respondLater("delete_provider", { ok: false, error: "Unknown provider." }); return; }
    p.storedAuth = "";
    p.configModels = [];
    p.custom = false;
    p.hidden = true;
    respondLater("delete_provider", { ok: true, providerId: id }, 220);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 220);
  }
  function fetchProviderModels(rec) {
    const id = String(rec.providerId || "demo").trim();
    const p = providerById(id);
    const prettyName = String(id || "Demo").split(/[-_.]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ") || "Demo";
    const name = (p && p.name) || prettyName;
    const base = (id || "demo").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "demo";
    const extra = [
      { id: base + "-demo-mini", name: name + " Mini", contextWindow: 128000, maxTokens: 32768, input: ["text"] },
      { id: base + "-demo-pro", name: name + " Pro", contextWindow: 1000000, maxTokens: 128000, input: ["text", "image"] },
    ];
    respondLater("fetch_provider_models", { ok: true, models: extra }, 700);
  }
  function openConfigFile(rec) {
    const file = rec.file === "auth" ? "auth.json" : rec.file === "settings" ? "settings.json" : "models.json";
    respondLater("open_config_file", { ok: true, path: AGENT_DIR + "\\" + file }, 120);
  }

  // ---------------------------------------------------------------------------
  // Simulated chat streaming
  // ---------------------------------------------------------------------------
  const state = {
    model: { id: "deepseek-flash", name: "DeepSeek V4.1 Flash", provider: "deepseek" },
    thinkingLevel: "high",
    teamwork: true,
    isStreaming: false,
    usage: {
      input: 18400, output: 2140, cacheRead: 92000, cacheWrite: 0, cacheHitRate: 83.3,
      contextTokens: 24800, contextPercent: 2.48, contextWindow: 1000000,
    },
    goal: { text: "", paused: false, achieved: false, createdAt: null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "" },
  };
  function usageSnapshot() {
    const u = state.usage;
    const total = u.contextTokens || 0;
    const cw = u.contextWindow || 1000000;
    return { ...u, contextPercent: cw ? (total / cw) * 100 : 0 };
  }
  function stateSnapshot() {
    return {
      model: { ...state.model },
      thinkingLevel: state.thinkingLevel,
      sessionFile: currentSessionFile,
      isStreaming: state.isStreaming,
      usage: usageSnapshot(),
      goal: { ...state.goal },
      teamwork: state.teamwork,
      theme: demoTheme(),
    };
  }
  let activeTurn = null;
  let generating = false;
  let pendingPrompts = [];
  function currentMessagesArray() { return messagesBySession.get(currentSessionFile) || []; }
  function makeReply(text) {
    const low = String(text || "").toLowerCase();
    if (/\b(background|background task|dev server|watch)\b/.test(low) || (/\btests?\b/.test(low) && /\b(run|start|watch|background)\b/.test(low))) {
      startJob("npm test -- --watch=false");
      return {
        thinking: "The user wants a long-running task. I'll start a tracked background job so it appears in the Environment card and keeps running after this reply.",
        text: "Started **npm test -- --watch=false** as a background job. Open **Environment → Background jobs** to watch its output, copy it, or stop it.\n\nWhile it runs, keep typing here — try sending another message now to see the queue.",
      };
    }
    if (/\b(settings?|api key|provider|model|custom endpoint|models)\b/.test(low)) {
      return {
        thinking: "The user is asking about configuration. I should point them to the Settings dialog and the Models tab.",
        text: "Open **Settings → Models** (click the connection status in the sidebar or choose **More → Settings**).\n\nThere you can:\n\n- add an API key to a built-in provider\n- click **Add model provider** for a third-party provider\n- choose **Custom model API** to add an endpoint and its models\n- click **Fetch available models** to try a demo model list\n\nSaved providers become available in the **Model** pill without restarting the demo.",
      };
    }
    if (/\b(hello|hi|hey)\b/.test(low)) {
      return {
        thinking: "A short greeting is enough.",
        text: "Hello! This is a simulated Appello Harness session. Try **Settings → Models**, expand **Environment → Background jobs**, or ask me to run the tests in the background.",
      };
    }
    if (/health|express|endpoint/.test(low)) {
      return {
        thinking: "The user is asking about the health endpoint, so I'll show the route with a short code sample.",
        text: "Here is the health route from this demo session:\n\n```js\napp.get(\"/health\", (req, res) => {\n  res.json({\n    ok: true,\n    uptime: process.uptime()\n  });\n});\n```\n\nIn the real app the pi agent edits files with tools and streams the tool output here. In this browser demo only the chat UI is simulated.",
      };
    }
    return {
      thinking: "This is a simulated assistant response. I'll answer briefly and point to the hands-on features.",
      text: "This is a simulated reply — the live demo runs entirely in your browser.\n\nHere is a small example of the rendered markdown:\n\n```js\nfor (let i = 0; i < 3; i++) {\n  console.log(\"Appello Harness demo\", i);\n}\n```\n\nTry asking me to **run the tests in the background**, or open **Settings → Models** and add a provider.",
    };
  }
  async function runTurn(text) {
    if (generating) { pendingPrompts.push(text); return; }
    const turn = { aborted: false, dead: false };
    activeTurn = turn;
    generating = true;
    state.isStreaming = true;
    const userMsg = { id: "m" + (++messageSeq), role: "user", content: text, ts: Date.now() };
    appendMessage(userMsg);
    broadcast({ type: "message_start", message: userMsg });
    broadcast({ type: "agent_start" });
    const reply = makeReply(text);
    broadcast({ type: "message_start", message: { role: "assistant", content: [] } });
    const chunkSize = 3;
    let sentThinking = "";
    let sentText = "";
    let aborted = false;
    if (reply.thinking) {
      for (let i = 0; i < reply.thinking.length; i += chunkSize) {
        await sleep(16);
        if (turn.dead) return;
        if (turn.aborted) { aborted = true; break; }
        const delta = reply.thinking.slice(i, i + chunkSize);
        sentThinking += delta;
        broadcast({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta } });
      }
    }
    if (!aborted) {
      for (let i = 0; i < reply.text.length; i += chunkSize) {
        await sleep(16);
        if (turn.dead) return;
        if (turn.aborted) { aborted = true; break; }
        const delta = reply.text.slice(i, i + chunkSize);
        sentText += delta;
        broadcast({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
      }
    }
    if (turn.dead) return;
    const finalText = aborted ? sentText : reply.text;
    const finalThinking = aborted ? sentThinking : reply.thinking;
    const parts = [];
    if (finalThinking) parts.push({ type: "thinking", thinking: finalThinking });
    if (finalText) parts.push({ type: "text", text: finalText });
    const outputTokens = Math.max(1, Math.round(finalText.length / 4));
    const inputTokens = Math.max(1, Math.round(String(text).length / 4));
    state.usage.output += outputTokens;
    state.usage.input += inputTokens;
    state.usage.contextTokens = (state.usage.contextTokens || 0) + outputTokens + inputTokens;
    const assistantMsg = { id: "m" + (++messageSeq), role: "assistant", content: parts, ts: Date.now(), usage: { input: inputTokens, output: outputTokens, cacheRead: 0, cacheWrite: 0 } };
    if (parts.length) appendMessage(assistantMsg);
    broadcast({ type: "message_end", message: assistantMsg });
    await sleep(120);
    if (turn.dead) return;
    state.isStreaming = false;
    broadcast({ type: "agent_end" });
    await sleep(220);
    if (turn.dead) return;
    broadcast({ type: "agent_settled", aborted: turn.aborted || aborted });
    activeTurn = null;
    generating = false;
    if ((turn.aborted || aborted) && pendingPrompts.length) pendingPrompts = [];
    schedulePending();
  }
  function schedulePending() {
    if (!pendingPrompts.length) return;
    setTimeout(() => {
      if (generating || activeTurn || !pendingPrompts.length) return;
      const text = pendingPrompts.shift();
      void runTurn(text);
    }, 450);
  }
  function queueUserPrompt(text) {
    const clean = String(text || "").trim();
    if (!clean) return;
    if (generating) { pendingPrompts.push(clean); return; }
    void runTurn(clean);
  }
  function abortTurn() {
    if (activeTurn) activeTurn.aborted = true;
    pendingPrompts = [];
  }
  function stopGenerationSilently() {
    if (activeTurn) {
      activeTurn.aborted = true;
      activeTurn.dead = true;
    }
    activeTurn = null;
    generating = false;
    state.isStreaming = false;
    pendingPrompts = [];
  }

  // ---------------------------------------------------------------------------
  // Demo workspace files and export
  // ---------------------------------------------------------------------------
  const fileTree = new Map();
  const fileContents = new Map();
  const srcDir = WORKSPACE_PATH + "\\src";
  fileTree.set(WORKSPACE_PATH, [
    { name: "src", dir: true, path: srcDir, size: 0 },
    { name: "package.json", dir: false, path: WORKSPACE_PATH + "\\package.json", size: 412 },
    { name: "README.md", dir: false, path: WORKSPACE_PATH + "\\README.md", size: 920 },
    { name: "health-report.txt", dir: false, path: WORKSPACE_PATH + "\\health-report.txt", size: 240 },
  ]);
  fileTree.set(srcDir, [
    { name: "server.js", dir: false, path: srcDir + "\\server.js", size: 1840 },
    { name: "health.test.js", dir: false, path: srcDir + "\\health.test.js", size: 1260 },
  ]);
  fileContents.set(WORKSPACE_PATH + "\\package.json", "{\n  \"name\": \"health-api\",\n  \"version\": \"1.2.0\",\n  \"scripts\": {\n    \"dev\": \"vite --port 4173\",\n    \"test\": \"node --test\",\n    \"lint\": \"eslint .\"\n  }\n}\n");
  fileContents.set(WORKSPACE_PATH + "\\README.md", "# Health API\n\nA tiny Express service used in the Appello Harness live demo.\n\n## Endpoints\n\n- `GET /health` - returns `{ ok, uptime }`\n");
  fileContents.set(WORKSPACE_PATH + "\\health-report.txt", "GET /health -> 200 { ok: true, uptime: 42.1 }\nGET /missing -> 404\ntests: 3 passed, 0 failed\n");
  fileContents.set(srcDir + "\\server.js", "import express from \"express\";\n\nconst app = express();\n\napp.get(\"/health\", (req, res) => {\n  res.json({ ok: true, uptime: process.uptime() });\n});\n\nexport default app;\n");
  fileContents.set(srcDir + "\\health.test.js", "import test from \"node:test\";\nimport assert from \"node:assert/strict\";\n\ntest(\"GET /health returns ok\", async () => {\n  assert.equal(1 + 1, 2);\n});\n");
  function filesPayload(dir) {
    const target = dir || WORKSPACE_PATH;
    const entries = fileTree.get(target) || [];
    return {
      path: target,
      parent: target === WORKSPACE_PATH ? null : WORKSPACE_PATH,
      entries: entries.map((e) => ({ ...e })),
    };
  }
  function messageText(m) {
    if (typeof m.content === "string") return m.content;
    return (m.content || []).filter((p) => p && p.type === "text").map((p) => p.text).join("\n");
  }
  function exportMarkdown() {
    const s = currentSession();
    let out = "# " + ((s && (s.name || s.firstUser)) || "Appello Harness demo session") + "\n\n";
    for (const m of currentMessagesArray()) {
      out += (m.role === "user" ? "## User\n\n" : "## Assistant\n\n") + messageText(m) + "\n\n";
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Bridge command handling
  // ---------------------------------------------------------------------------
  const demoCommands = [];
  function buildGoal() { return { ...state.goal }; }
  function newSession() {
    stopGenerationSilently();
    const file = "C:\\Users\\demo\\.pi\\sessions\\health-api\\" + new Date().toISOString().replace(/[:.]/g, "-") + "_demo.jsonl";
    sessions.push({
      file, cwd: WORKSPACE_PATH, mtime: Date.now(), size: 0, count: 0,
      firstUser: "", name: "New Session",
    });
    messagesBySession.set(file, []);
    currentSessionFile = file;
    syncSessionChrome();
    broadcast({ type: "session_switched", file });
  }
  function switchSession(file) {
    if (!sessionByFile(file)) return false;
    stopGenerationSilently();
    currentSessionFile = file;
    syncSessionChrome();
    broadcast({ type: "session_switched", file });
    return true;
  }
  function handleCommand(rec) {
    if (!rec || !rec.type) return;
    const type = rec.type;
    switch (type) {
      case "get_state": return respond("get_state", stateSnapshot());
      case "get_messages": return respond("get_messages", { messages: currentMessagesArray() });
      case "crew_list": return respond("crew_list", { runs: demoCrewRuns });
      case "crew_clear": {
        const id = rec.runId ? String(rec.runId) : "";
        for (let i = demoCrewRuns.length - 1; i >= 0; i--) {
          const run = demoCrewRuns[i];
          if (id && run.runId !== id) continue;
          if (["queued", "planning", "running"].includes(String(run.status || ""))) continue;
          demoCrewRuns.splice(i, 1);
        }
        return respond("crew_clear", { ok: true, removed: id ? [id] : [], skipped: [] });
      }
      case "get_goal": return respond("get_goal", { goal: buildGoal() });
      case "get_commands": return respond("get_commands", { commands: demoCommands });
      case "get_automations":
        return respond("get_automations", {
          ok: true, automations: demoAutomationsPayload(), now: Date.now(),
          currentCwd: WORKSPACE_PATH, workspaces: [{ name: "health-api", path: WORKSPACE_PATH }],
        });
      case "create_automation": {
        const name = String(rec.name || "").trim();
        const instruction = String(rec.instruction || "").trim();
        if (!name || !instruction) return respond("create_automation", { ok: false, error: "Name and instruction are required" }, false);
        const task = {
          id: uid("auto"), name, instruction, workspace: String(rec.workspace || WORKSPACE_PATH),
          sessionMode: rec.sessionMode === "new" ? "new" : "reuse", sessionId: null,
          repeat: String(rec.repeat || "once"), date: String(rec.date || ""), time: String(rec.time || "09:00"),
          weekday: Number.isFinite(Number(rec.weekday)) ? Number(rec.weekday) : 5,
          timezone: String(rec.timezone || "UTC"), status: "enabled",
          createdAt: Date.now(), updatedAt: Date.now(), nextRunAt: demoNextRun(rec),
          lastRunAt: null, lastStatus: "", lastError: "", lastDurationMs: 0, runCount: 0, running: false,
        };
        demoAutomations.push(task);
        broadcastAutomations();
        return respond("create_automation", { ok: true, task: { ...task }, automations: demoAutomationsPayload() });
      }
      case "update_automation": {
        const task = demoAutomations.find((t) => t.id === String(rec.id || ""));
        if (!task) return respond("update_automation", { ok: false, error: "Automation task not found" }, false);
        for (const k of ["name", "instruction", "workspace", "sessionMode", "repeat", "date", "time", "weekday", "timezone", "status"]) {
          if (rec[k] !== undefined) task[k] = rec[k];
        }
        task.weekday = Number.isFinite(Number(task.weekday)) ? Number(task.weekday) : 5;
        task.updatedAt = Date.now();
        task.nextRunAt = task.status === "enabled" ? demoNextRun(task) : null;
        broadcastAutomations();
        return respond("update_automation", { ok: true, task: { ...task }, automations: demoAutomationsPayload() });
      }
      case "delete_automation": {
        const idx = demoAutomations.findIndex((t) => t.id === String(rec.id || ""));
        if (idx < 0) return respond("delete_automation", { ok: false, error: "Automation task not found" }, false);
        demoAutomations.splice(idx, 1);
        broadcastAutomations();
        return respond("delete_automation", { ok: true, automations: demoAutomationsPayload() });
      }
      case "run_automation": {
        const task = demoAutomations.find((t) => t.id === String(rec.id || ""));
        if (!task) return respond("run_automation", { ok: false, error: "Automation task not found" }, false);
        if (task.running) return respond("run_automation", { ok: false, error: "Automation is already running" }, false);
        task.running = true; task.lastStatus = "running"; task.lastRunAt = Date.now();
        broadcastAutomations();
        setTimeout(() => {
          task.running = false; task.lastStatus = "ok"; task.lastError = "";
          task.lastDurationMs = 1200; task.runCount = (task.runCount || 0) + 1; task.updatedAt = Date.now();
          if (task.status === "enabled" && task.repeat === "once") { task.status = "ended"; task.nextRunAt = null; }
          broadcastAutomations();
        }, 1200);
        return respond("run_automation", { ok: true, automations: demoAutomationsPayload() });
      }
      case "get_team_templates":
        return respond("get_team_templates", {
          ok: true,
          templates: publicDemoTeamTemplates(),
          workspaces: workspaces.slice(),
        });
      case "create_team_template": {
        const name = String(rec.name || "").trim();
        const prompt = String(rec.prompt || "").trim();
        if (!name || !prompt) return respond("create_team_template", { ok: false, error: "Team template name and prompt are required" }, false);
        const template = {
          id: uid("team"), name,
          description: String(rec.description || "").trim(),
          workspace: String(rec.workspace || "").trim(),
          prompt, createdAt: Date.now(), updatedAt: Date.now(),
        };
        demoTeamTemplates.push(template);
        broadcastDemoTeamTemplates();
        return respond("create_team_template", { ok: true, template: { ...template }, templates: publicDemoTeamTemplates() });
      }
      case "update_team_template": {
        const template = demoTeamTemplates.find((t) => t.id === String(rec.id || ""));
        if (!template) return respond("update_team_template", { ok: false, error: "Team template not found" }, false);
        const name = rec.name === undefined ? template.name : String(rec.name || "").trim();
        const prompt = rec.prompt === undefined ? template.prompt : String(rec.prompt || "").trim();
        if (!name || !prompt) return respond("update_team_template", { ok: false, error: "Team template name and prompt are required" }, false);
        template.name = name;
        if (rec.description !== undefined) template.description = String(rec.description || "").trim();
        if (rec.workspace !== undefined) template.workspace = String(rec.workspace || "").trim();
        template.prompt = prompt;
        template.updatedAt = Date.now();
        broadcastDemoTeamTemplates();
        return respond("update_team_template", { ok: true, template: { ...template }, templates: publicDemoTeamTemplates() });
      }
      case "delete_team_template": {
        const id = String(rec.id || "");
        const idx = demoTeamTemplates.findIndex((t) => t.id === id);
        if (idx < 0) return respond("delete_team_template", { ok: false, error: "Team template not found" }, false);
        demoTeamTemplates.splice(idx, 1);
        broadcastDemoTeamTemplates();
        return respond("delete_team_template", { ok: true, templates: publicDemoTeamTemplates() });
      }
      case "get_skills": return respond("get_skills", { skills: [], roots: [], at: Date.now(), cwd: WORKSPACE_PATH });
      case "get_session_memory": return respond("get_session_memory", demoMemoryInfo());
      case "set_session_memory": {
        demoSessionMemory.enabled = rec.enabled !== false;
        const info = demoMemoryInfo();
        respond("set_session_memory", info);
        broadcast({ type: "session_memory", ...info });
        return;
      }
      case "set_session_memory_autocarry": {
        demoSessionMemory.autoCarry = rec.enabled === true;
        const info = demoMemoryInfo();
        respond("set_session_memory_autocarry", info);
        broadcast({ type: "session_memory", ...info });
        return;
      }
      case "get_memory": return respond("get_memory", {
        files: [{
          name: "Current session memory archive",
          path: DEMO_MEMORY_PATH,
          scope: "session",
          content: DEMO_MEMORY_TEXT,
          size: DEMO_MEMORY_TEXT.length,
          mtime: NOW,
        }],
        searched: [],
        at: Date.now(),
        cwd: WORKSPACE_PATH,
      });
      case "get_changelog": return respond("get_changelog", { text: "# Changelog\n\n## 1.9.16\n\n**Web activity peek: the workspace browser tab shows the page an agent's web tool is reading.**\n\n- **Web activity peek:** while an agent runs a web tool — DonSeTch `web_search`, `web_fetch`, `web_crawl` or `web_screenshot`, or the keyless fallbacks `web_search_bing` and `web_fetch_research` — and the Quick actions overlay is open, the harness opens one auto browser tab in that workspace pane and points it at the page the tool is reading. Searches open the DuckDuckGo results URL (`https://html.duckduckgo.com/html/?q=` + the encoded query); fetches, crawls and screenshots open the fetched URL. When the tool ends the tab closes and the Quick actions overlay that was open comes back. If Quick actions is not open, nothing happens.\n- **One shared tab:** concurrent web tools reuse the same auto tab instead of stacking tabs, and it only closes once the last of them ends.\n- **No external browser:** the peek renders in the existing workspace browser pane — the WebView2 pane in the desktop app, the `/web` proxy iframe in a browser client — so nothing new is installed and no external Chrome is launched.\n- **Direct chats and pi-crew subagents:** the bridge broadcasts the activity for direct chat tool calls, and pi-crew subagents (which have no bridge of their own) POST theirs to the parent bridge's token-protected `POST /web_activity` route, so worker web tools get the same tab.\n- **Fix:** `tool_execution_end` carries no `args`, so `webActivityFor()` returned null on the end phase and the peek tab never closed. The start-phase activity is now cached per `toolCallId` in `WEB_PEEK_ACTIVE` and replayed when the end phase arrives; a known web tool name alone still emits an end so the tab closes even if its start was never observed.\n\n## 1.9.12\n\n**DonSeTch takes over web research; pi-web-search is retired.**\n\n- **DonSeTch is the primary web backend:** `product/config/settings.json` now ships `npm:donsetch@5.9.3`. Its pi extension starts `donsetch mcp --supervised` and registers `web_search`, `web_fetch`, `web_crawl` and `web_screenshot`. It is a local Rust binary with no required API keys or accounts; optional search-provider keys, a self-hosted SearXNG endpoint or a proxy pool are configured in `donsetch settings` (BYOK), and the keyless defaults are what ship.\n- **Bot walls and browser-only pages:** `web_fetch` returns pages and PDFs as Markdown and falls back to its bundled browser when a site blocks the plain HTTP reader or serves an empty shell, so pages behind Cloudflare AI-bot checks still return content. Login gates and incomplete sources stay explicit outcomes.\n- **pi-web-search retired:** `npm:pi-web-search@1.7.0` is gone from the shipped `settings.json` packages, and `tools/ci-bootstrap-pi.ps1` pins `npm:donsetch@5.9.3` in the same position instead.\n- **`web_fetch` ownership:** `donsetch` sits before `pi-dev-team` in the packages array so DonSeTch's `web_fetch` is the one that loads (pi keeps the first registration per tool name).\n- **Fallbacks kept:** `product/extensions/web-tools.ts` still registers the keyless `web_search_bing` and `web_fetch_research` tools; its description and prompt guidelines now present them as fallbacks for when a DonSeTch tool is missing, rate-limited or fails, and no longer present provider-native `web_search` as the tool to use.\n- **Researcher and automation guidance:** the automation prompt in `product/extensions/pi-remote.ts` and `product/agents/researcher.md` send web work to DonSeTch first; the researcher whitelist gains `web_fetch`, `web_crawl` and `web_screenshot`, and `SAFE_TOOLS` allows them while dropping the dead `url_context`.\n- **Skill and docs:** the harness skill and website pages describe DonSeTch as the primary web backend; provider-native `web_search` is noted as retired because it still 404s on llama.cpp (`/api/web_search`).\n## 1.9.11\n\n- **Qwen4 regression test fixed for 8.3 short-path TEMP:** GitHub runners expose `$env:TEMP` in 8.3 form; setup-qwen4.ps1 expands it when writing the launcher, so the test now normalizes its expected paths the same way. Verified under normal and short TEMP on PS 5.1, pwsh 7.4.6 and 7.5.4.\n\n## 1.9.10\n\n- **Qwen4 router port fixed:** the 256K MTP Vision launcher serves on http://127.0.0.1:8080 again (1.9.9 briefly moved it to 35598); install.ps1 migrates Appello-managed launchers pinned to 35598 with a .bak backup and never re-downloads the model or llama.cpp. Set the llama.cpp URL to http://127.0.0.1:8080 and restart Appello Harness after updating.\n- **CI hardening:** the Qwen4 regression test runs setup-qwen4.ps1 in-process so space-containing paths survive every shell handoff, and a temp-folder scenario proves a managed 35598 launcher migrates to 8080 with a .bak.\n\n## 1.9.9\n\n- **Named workspaces:** add a workspace with the native folder picker; chats group under every saved workspace that contains them, and deleting a workspace keeps its chats.\n- **Strict Workspace Write:** file and command tools run silently only when everything they touch resolves inside the selected workspace; anything outside prompts with a plain-language What this does summary, the raw command and a deduplicated Touches list.\n- **Clickable path chips:** absolute paths in chat messages open a menu with Open and Open folder.\n- **Qwen4 256K MTP Vision:** two-file Swift-Qwen4-35B-A3B LiberShift download (about 30.4 GB, MTP built in), CUDA 13.5 default llama.cpp setup, and the router-mode start-llamacpp-qwen4-256k-mtp.cmd + qwen4-256k-mtp.ini preset on port 8080.\n- **Teamwork config:** shipped pi-crew.json uses local defaults and team templates are preserved across reinstalls; pi 1.11.0 is pinned.\n\n## 1.9.8\n\n- **Team templates shipped:** the More → Team templates page, its four bridge commands and the skill docs are committed; they previously existed only in the installed working copy.\n- **Teamwork reload no longer drops:** a teamwork toggle during a busy chat queues /remote-reload at the next turn boundary instead of giving up after 30s.\n- **Agent calls forced synchronous:** interactive Agent/crew_agent calls with run_in_background=true are rewritten to sync, because async agents vanish in this setup; the nudge says one synchronous Agent call per role.\n\n## 1.9.7\n\n- **Image and text in one turn:** an attached image plus typed text now reach the agent as a single user message instead of two turns. The UI sends one prompt_image carrying images[] and the text; the bridge delivers text and images together in one sendUserMessage.\n\n## 1.9.6\n\n- **Qwen4 reasoning metadata fixed:** local model discovery now recognizes qwen4 names and Ollama thinking/reasoning capabilities, so Qwen4 models expose their Thinking Level menu instead of only No reasoning. The Qwen4 shim advertises completion, vision and thinking in /api/show.\n\n## 1.9.5\n\n- **Agent teamwork indicator restored:** pi-crew runs are found under the user-level state root, the session bar keeps a teamwork on chip between runs, and a new read-only Watch live / View log dialog polls GET /crew/live for agent progress, tools, activity and summaries. The jobs and teamwork chips keep their labels on one line.\n\n## 1.9.4\n\n- **Per-model auto-compaction thresholds:** the Model menu gains a Compact threshold editor with presets and a custom 15-98 range. Overrides are stored per provider/model in pi-auto-compact.json with the global threshold as fallback; the shipped extension is patched for per-model thresholds.\n- **Background jobs from every chat:** the hub aggregates each live worker's jobs into one Environment card with chat labels, forwards Stop/Clear to the owning worker, and tags job_list with a request nonce.\n- **Chat switching fixed:** the hub adopts a worker's canonical session file after pi console promotion or late resolution, updates active/console/queued state, and matches by session id when a path is stale. This fixes the stale-path error after a pi console promotion.\n- **Raw extension copy fallback:** a pi-remote.ts copy without the installer placeholder rewrite now finds ~/pi-remote/web.\n\n## 1.9.3\n\n- **Background in-client updates:** after an update is accepted, the installer downloads and is SHA-256 verified off the UI thread while the app remains usable. Settings shows progress; the installer runs silently and the app restarts when ready.\n- **Desktop shell version fixed:** the 1.9.1 and 1.9.2 releases still embedded the 1.7.0 desktop shell. The release workflow now builds the desktop app from source for every tag.\n- **Non-standard copies update too:** a copy outside the standard install folder installs the verified update to the standard location and launches it.\n\n## 1.9.2\n\n- **Live web research:** new web_search_bing and web_fetch_research tools plus the read-only researcher agent; automation workers load ambient extensions and stock/market prompts route to researcher.\n- **Automation guardrails:** blocks stale team waits and whole-disk searches; 90-minute watchdog with a planning deadline; failed sessions are archived or rotated to a fresh id; same-day reports are reused.\n- **Watch live:** a read-only live monitor in the Automations card shows status, elapsed time, manager tool activity, and research-agent progress without opening the chat.\n- **Compaction recovery:** auto-continue now queues its continuation with deliverAs followUp, preventing empty final answers after context compaction.\n\n## 1.9.1\n\n- **Automation scheduling fixed:** the timezone conversion could overshoot by twice the UTC offset; configured local times now compute correctly and existing future schedules self-heal.\n- **Automation chats and Local Launchers fixed:** automation session ids with underscores open correctly, workers are rekeyed to their resolved session file, and get_launchers is answered by the hub.\n\n## 1.9\n\n- **Multiple live chats (headless by default, pi console on demand):** every opened chat runs in its own headless pi RPC worker so generation, background jobs and model state keep going while you switch chats. The pi (connected session) console opens only when requested, promotes the selected chat to an interactive TUI, waits for running turns/jobs to settle instead of aborting, and returns the chat to headless once idle after closing or switching away. Finished background-job history survives the handoff.\n- **Chat isolation:** session memory and ongoing goals are per chat by default. The composer footer has a New chats inherit memory pill (or /session-memory carry on|off) to opt into carrying the latest chat into the next new chat.\n- **Docs, website and demo refreshed:** the site documents the multi-chat model and on-demand pi console, and the demo includes the memory bar, carry pill and updated composer.\n\n## 1.8\n\n- **Session memory / token trimming:** added `product/extensions/session-memory.ts`. Long chats keep the current turn plus the newest complete turns verbatim, inject a compact hybrid memory card (deterministic facts + optional background model summary), and archive older turns without deleting pi's original session transcript. A new chat in the same workspace automatically carries the previous session's memory and shows a visible **Session memory** bar with an on/off toggle in the web UI; `/session-memory` supports `status`/`on`/`off`/`refresh`. Memory files live under `~/.pi/agent/session-memory/<workspace-hash>/` and the card points at the memory file + full transcript so models use the existing `read`/`grep` tools instead of adding new tool schemas. `pi-vcc`'s default compaction override now ships off so there are not two competing summary systems.\n- **Memory dialog:** the composer's Active memory icon now shows the current session memory archive first (with its live content and path), then AGENTS.md/CLAUDE.md. The Session memory bar also explains its behavior in its hover tooltip and no longer overlaps the usage strip.\n- **Composer folder row:** added session-level Copy and Branch actions and a live local clock next to the workspace folder; removed the unused Good/Bad response buttons.\n- **Release highlights:** automatic workspace memory for new chats, a compact hybrid memory card, the context guard for dense tool output, the Session memory bar and archive dialog, and a cleaner composer with conversation actions and a live clock.\n- **Context guard for dense local-model output:** added `product/extensions/context-guard.ts`. It caps oversized tool results before saving (8,000 chars for shell/search output, 24,000 for file reads), trims oversized tool results already present in an active session on every request, uses an emergency cap when previous usage is still over the model's input budget, and restores a sane output-token budget when stale high-water usage would otherwise clamp the next request to one token. `/context-guard` reports the active limits and usage. This prevents sessions from reaching ~97% context because a single command dump tokenized at nearly one token per character, which previously left compaction with \"Nothing to compact\".\n- **Regression coverage:** `tools/test_context_guard.mjs` is now part of the release workflow.\n- **Session memory regression:** `tools/test_session_memory.mjs` is part of the release workflow.\n- **Qwen4 guidance:** keep `maxTokens` at 16,384 on a 65,536-token local context; local-models already defaults to 16,384.\n\n## 1.7.0\n\n- **New Automation tasks feature:** a full-page Automation tasks view in the sidebar for scheduling recurring pi agent work. It includes Enabled / Paused / Ended / All tabs, search, eight recommended templates (Daily brief, Weekly review, Issue scan, Plugin compatibility check, Topic and paper tracking, Branch and worktree cleanup, Weather and travel, Weekly workout plan), and a + New menu with Create manually and Create in a session.\n- **Manual scheduling form:** task name, instruction, Run in (reuse one dedicated session or create a new session each run), linked workspace, repeat (Once, Daily, Weekdays, Weekly), date or weekday, time and an IANA time zone.\n- **Task management:** cards show status, schedule, next/last run, workspace, session mode and instruction, with Pause/Resume, Run now, Edit and Delete. Tasks persist in `~/.pi/agent/automations.json`.\n- **Scheduler and headless execution:** pi-remote checks due tasks every 15 seconds and starts a headless child pi process in the linked workspace using a stable `--session-id` to reuse one session per task (or a fresh one for new-session tasks). One-time tasks move to Ended after running, repeating tasks reschedule, and overdue tasks run when Appello/pi starts. The interactive chat session is not switched or interrupted.\n- **Agent tool and chat creation:** the `automation_create` tool lets the agent create scheduled tasks from a conversation. Create in a session opens a new chat with a prepared prompt, and recommended templates prefill the composer.\n- **Demo, docs and site:** the live demo mock supports automation commands and seeded tasks; the website adds an automation feature section, three new screenshots, updated SEO metadata, JSON-LD feature/screenshot/FAQ entries and llms.txt; all README files document the feature.\n\n## 1.6.3\n\n- **macOS local Qwen4 support:** added `examples/qwen4-local/setup-qwen4-macos.sh` and `examples/qwen4-local/start-llamacpp-qwen4-macos.command`. The setup script downloads the same three GGUF files with resumable `curl`, finds or downloads a macOS `llama.cpp` build (`--brew` supported), and installs the launcher, `shim.js` and `qwen4-macos.env` into `~/.pi/agent/launchers`. The launcher detects Apple Silicon and unified memory, uses Metal (`GPULAYERS=99`) with RAM-based context/batch defaults, loads the mmproj projector for vision, starts the Ollama shim on `11434`, and falls back to CPU layers on Intel Macs. MTP speculative decoding stays off by default on macOS. The Windows installer and desktop shell remain Windows-only; macOS uses pi + pi-remote manually with these scripts.\n- **Message rendering, follow-scroll, session-scoped background jobs, tray/single-instance desktop shell and local-model vision detection** from 1.6.2 remain included.\n\n## 1.6.2\n\n- **Fixed chat and code rendering:** streaming, final and restored messages now use the same markdown renderer, so fenced code blocks always get the proper code block (header, copy/collapse, syntax colors). Tool results and user prompts are no longer rendered twice as plain assistant messages, ANSI escape garbage in code blocks is gone, and fenced blocks now accept language tags like `c++`, CRLF and unclosed fences.\n- **Fixed follow-scroll and Jump to latest:** the button now snaps to the newest message and re-arms auto-follow. Only deliberate user scrolling (mouse wheel up, scrollbar drag, touch drag toward older messages, scroll keys) pauses following; reaching the bottom or pressing the button resumes it. Streaming keeps following the latest message.\n- **Session-scoped background jobs:** job cards, the session bar count, the jobs popover and the Environment card only show background jobs started in the current chat. New Session starts clean; old jobs keep running and reappear when switching back to their chat. Clear finished only clears finished jobs for the current session.\n- **Cleaner empty chat:** the floating usage pill is hidden on the welcome screen so it no longer covers the \"What are we building?\" heading.\n- **Local model vision detection:** the local-models extension now reads Ollama `/api/show` `capabilities` (e.g. `vision`), so Qwen4 with the mmproj projector is advertised with image input on fresh installs instead of being reported as text-only.\n- **Desktop shell tray behavior:** closing the window with X now hides the app to the system tray so generation keeps running; the tray menu has Open Appello Harness and Quit Appello Harness. Quit (and the updater) still exits fully.\n- **Single-instance desktop app:** launching Appello Harness again activates/restores the existing window (including from the tray) instead of opening a second window.\n\n## 1.6.1\n\n- **Fixed the automatic Qwen4 launcher migration for custom paths:** older installed launchers store `LLAMACPP`/`MODELDIR` as direct `set \"NAME=...\"` lines instead of `if not defined NAME set ...`. The migration now reads both forms so a card pointing at e.g. `F:\\llm\\llamacpp` and `F:\\llm\\models\\qwen4-35b-a3b` keeps those paths when it is upgraded to the adaptive launcher. The installer copy regression test now covers both launcher formats.\n- Kept the 1.6 adaptive GPU/VRAM profiles, GPU-aware backend selection and the in-app update flow.\n\n## 1.6\n\n- **Adaptive Qwen4 launcher:** `start-llamacpp-qwen4-tuned.cmd` now calls `qwen4-profile.ps1` on every start. It detects the GPU, VRAM, RAM and installed llama.cpp backend files, then emits `CTX`, `NCMOE`, `GPULAYERS`, `KV`, `DRAFTS`, `SPEC`, `VISION`, `BATCH` and `UBATCH` only for variables not already overridden by the user. A 24 GB card keeps the tuned profile (NCMOE=8, 64K context, q8_0 KV, MTP, vision); a 12 GB 5070 uses about NCMOE=30 and 16K context; an 11 GB 1080 Ti uses about NCMOE=32 and 8K without MTP/vision; 8 GB cards step down further; under 6 GB or no usable GPU falls back to CPU (`GPULAYERS=0`).\n- **GPU-aware setup:** `qwen4-hardware.ps1` detects NVIDIA GPUs with `nvidia-smi` (name, VRAM, compute capability, driver) and falls back to registry/WMI for AMD/Intel. Auto setup picks CUDA 13.5 for RTX 50-series (Blackwell), CUDA 12.4 for other NVIDIA cards (including Pascal), Vulkan for AMD/Intel and CPU otherwise.\n- **Existing launcher migration:** normal app updates and re-running setup replace Appello's old TUNED launcher with the adaptive one and keep a `.bak` backup; the launcher filename stays `start-llamacpp-qwen4-tuned.cmd`, so existing Local Launchers cards keep working. The profile helper scripts are copied beside it. `start-llamacpp-qwen4-tuned.cmd profile` prints the chosen profile, and the latest values are written to `%LOCALAPPDATA%\\AppelloHarness\\qwen4-profile.json`.\n- **Installer optional downloads:** the llama.cpp option now describes adaptive backend selection and the launcher option installs the adaptive launcher and profile helpers.\n- Kept all 1.5 in-app update and 1.4.1 reinstall fixes.\n\n## 1.5\n\n- **In-app updates:** when a new release is available, Appello Harness can now download the Windows installer, show download progress, verify the installer against the release's SHA-256 checksum, run it silently, and reopen itself when the update finishes. No manual GitHub download is needed. The app and its pi bridge are restarted so the updated files are not locked; saved sessions and settings are kept. The download is staged in `%LOCALAPPDATA%\\AppelloHarness\\updates` and a failed/unavailable installer falls back to the release page.\n- **Installer update helpers:** the setup exe accepts `--wait-pid <pid>` and `--launch-app` for the updater. Silent setup waits for the desktop process to exit (so the single-file EXE is not locked), installs, then relaunches it. Failures show a message box and reopen the current app.\n- **Settings update note:** Settings -> General now explains that updates are downloaded, checksum-verified and installed by the client.\n- Kept the 1.4.1 reinstall fixes: app runtime files refresh on every install while user settings, credentials, token and sessions are preserved, and incompatible pre-1.4 running bridges are restarted automatically.\n\n## 1.4.1\n\n- **Fixed reinstalls keeping stale runtime files:** `install.ps1` now refreshes app-owned files on every install instead of keeping existing copies. A fresh 1.4 install over an older installation kept the old `pi-remote.ts` extension, which served the new web index without the new `/vendor` and `/terminal` routes and caused `Terminal unavailable: Could not load /vendor/xterm.js`. Runtime files (extensions, terminal helper/node-pty, `bin`, `install`, `npm`, remote web/desktop and the bundled skill) now update in place while user configs (`settings.json`, `models.json`, `keybindings.json`, `pi-crew.json`, `pi-auto-compact.json`, `pi-vcc-config.json`, `web-search.json`), credentials and the bridge token are preserved.\n- **Older running bridges restarted automatically:** the desktop app now probes the running bridge for the terminal asset route before attaching. If an older pre-1.4 pi bridge is still running after an update, it is stopped and a fresh host-terminal bridge is started so the workspace terminal works instead of 404ing.\n- The bridge `/version` response now advertises its terminal/host-terminal/native-browser features for future compatibility checks.\n\n## 1.4\n\n- **Embedded terminal and split workspace:** the right-side workspace now hosts cmd.exe, PowerShell, pi terminals, browser tabs and image tabs. Terminals use xterm.js with a vendored node-pty runtime; tabs can be dragged between side-by-side panes, the divider resizes, panes can be split left or right, and closing all tabs returns to the workspace Start panel. The **+** button opens Quick Actions (Workspace files, New terminal, Browser, Images, More tools); images can be opened or dropped as tabs, and Browser has a draggable floating-window mode.\n- **Native browser tabs in the desktop app:** browser tabs render through real child WebView2 views instead of the server-side proxied iframe, so Google, YouTube and other modern sites load properly. Address/title sync, Back/Forward, reload, open-on-PC and floating browser are supported; the web/phone UI keeps the proxy fallback.\n- **Connected pi starts inside the harness:** the desktop shell launches the connected pi inside a hidden pseudo-console through `product/terminal/host-pty.mjs`, with no separate console window. The workspace automatically opens a **pi** tab showing that same connected TUI, so the left chat and terminal share one session; the terminal’s pi option reuses that tab. The window now opens maximized, and the workspace keeps a narrow default width so the chat stays wide.\n- **Desktop updates and polish:** the top Application menu was removed; GitHub update checking now lives in **Settings → General** with a startup checkbox and “Check for updates now”. The update card was cleaned up, the floating usage/status pill is centered with a deliberate 1-second hold-to-move gesture (double-click recenters), and the uninstaller now gets Start Menu and folder shortcuts plus the Appello icon.\n- **Provider cleanup:** deleting a provider now removes its config/key and hides it from the model menus while preserving unrelated `models.json` fields.\n- Kept the 1.3.5 Windows setup wizard, optional Qwen4/llama.cpp downloads, download percentages and the sanitized portable archive.\n\n## 1.3.5\n\n- Fixed the installer crash that showed `Split-Path : Cannot bind argument to parameter 'Path' because it is null` and exited with code 1 before copying any files. The stale `$MyInvocation.MyCommand.Path` call was removed from `installer\\install.ps1`.\n- Added a live download percentage beside the installer progress bar. Optional Qwen4/llama.cpp downloads now stream percentage updates and show `0%` / progress / `100%` while they run; the setup script uses `-ReportProgress` for a direct HTTP downloader with resume support.\n- Added `-SkipSystemChanges` to `install.ps1` for safe temporary-directory testing without touching PATH, shortcuts or the Windows uninstall entry.\n- Kept the 1.3.4 Windows setup wizard, logo, optional-download picker and fixed `install.ps1` behavior.\n\n## 1.3.4\n\n- Replaced the console bootstrap with a native Windows setup wizard (WinForms, no console window). It has the Appello logo and icon, Welcome -> Options -> Optional downloads -> Progress -> Finish pages, Next/Back/Cancel buttons, a live install log, and a Launch Appello Harness checkbox.\n- The optional downloads page offers tick boxes for the Qwen4-35B-A3B GGUF files (about 38 GB), the llama.cpp Windows x64 runtime, and the tuned launcher plus Ollama shim. The chosen items run through `examples\\qwen4-local\\setup-qwen4.ps1` after the core install, and a failure leaves the core installation intact and shows the log.\n- Installer options include a custom pi-remote folder and an automatic Node.js install check. The setup manifest requests `asInvoker` and uses the bundled Appello icon/logo; the compiler stamps the file/product version.\n- `setup-qwen4.ps1` accepts `-NoProgress` so installer-driven downloads keep the log readable.\n\n## 1.3.3\n\n- The Qwen4 setup script now acquires `llama.cpp` automatically when `llama-server.exe` is missing. It selects a Windows x64 build from `ggml-org/llama.cpp` releases: CUDA 12.4 when an NVIDIA GPU is detected, Vulkan for other GPUs and CPU otherwise, extracting the matching CUDA runtime DLL archive for CUDA builds.\n- Added `-LlamaCppBackend` (`auto`, `cuda12`, `cuda13`, `vulkan`, `cpu`), `-LlamaCppTag` (pin a release such as `b13360`), `-SkipLlamaCpp` and `-ForceLlamaCpp` options. Existing `llama-server.exe` builds are reused by default.\n- Updated the main README, example README, portable README and website Local models card with the automatic llama.cpp setup and its options.\n\n## 1.3.2\n\n- Fixed the Qwen4 example packaging: `start-llamacpp-qwen4-tuned.cmd` was covered by the repository's `start-*.cmd` ignore rule, so it was missing from the v1.3.1 tag and portable archive. The launcher is now unignored for `examples/qwen4-local` and is included in the repo, npm package and portable archive.\n\n## 1.3.1\n\n- Added [`examples/qwen4-local`](examples/qwen4-local): a ready-made local setup for `OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF` with a resumable downloader for `Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf`, `mmproj-Qwen4-35B-A3B-Uncensored-BF16.gguf` and `mtp-Qwen4-35B-A3B-Uncensored-Q4_K_M.gguf`, the tuned `start-llamacpp-qwen4-tuned.cmd` launcher (NCMOE=8, q8_0 KV, 64K context, MTP drafts and vision) and the `shim.js` Ollama API bridge. `setup-qwen4.ps1` (or `setup-qwen4.cmd`) checks disk space, downloads with `hf` when available or resumable `curl.exe`, verifies the file sizes and installs the launcher and shim into `%USERPROFILE%\\.pi\\agent\\launchers` for **More → Local Launchers**.\n- The portable archive now includes `remote/examples/qwen4-local`; README, the portable README and the website's Local models card point to the example.\n\n## 1.3\n\n- Native **Appello Harness desktop app**: a self-contained WebView2 window that opens the pi-remote UI directly, or asks for a working folder, starts pi and waits for the bridge when it is not running. It reads the normal bridge token and sends external links to the default browser.\n- The Windows installer and portable archive now embed `desktop/AppelloHarness.exe`; Desktop and Start Menu shortcuts launch the desktop app, and the installer reports an error if the app is missing from the payload. The prebuilt single-file EXE is committed to the repository in compressed form.\n- **pi themes across the UI**: More → Theme applies any installed pi theme (system, light, dark and the crew palettes) to the whole desktop and web UI, while also switching the pi TUI theme and persisting the choice.\n- **Access modes and approval prompts**: the composer chip switches between **Read Only**, **Workspace Write** and **Full access**, with Allow/Deny prompts for commands and actions outside the current mode; the mode is saved with the session.\n- **To-dos panel** above the composer with collapse and close controls, plus collapsible sidebar workspace folders with persisted state.\n- **Local Launchers** for running custom `.cmd` and `.bat` files as background jobs.\n- The **Appello logo mark now forms the A** in the Appello wordmark in the sidebar and tools panel header.\n- Layout and polish: roomier, centered chat and tool output with aligned composer, queue, goal and To-dos bars; removed the Scoped models and Session tree entries from the More menu and slash commands; the Changelog dialog now loads the Appello Harness `CHANGELOG.md` from GitHub with a local fallback.\n- Website and docs refreshed: new screenshots for the desktop UI, updated logo and favicon, rebuilt Open Graph card, new feature sections, sanitized demo crew runs and updated README images.\n- Android WebView client attached as `AppelloHarness-1.3.apk` (debug-signed, Android 8.0+).\n\n## 1.2\n\n- Settings dialog with **Account**, **General**, **Models** and **Agent presets** tabs. The Models tab lists configured providers, supports API keys and model management, and opens the local config files.\n- Add model provider wizard: third-party providers from the pi catalog, or a **Custom model API** with provider ID, display name, OpenAI Chat Completions / OpenAI Responses / Anthropic Messages / Gemini API protocol, base URL, API key, and model definitions (context window, max output tokens, Text/Image inputs, reasoning levels).\n- Model-provider actions: add/edit providers, set or clear API keys, fetch available models from the endpoint, and delete custom providers. Provider changes refresh the live model registry without restarting pi, and `models.json`/`auth.json` preserve unrelated fields and handle UTF-8 BOMs.\n- Redesigned background jobs as the **Environment** card: workspace name/path, collapsible Background jobs count, single status-sorted list with running/success/failed icons, relative ages, and expandable command/output panels with Copy and Stop. The right tools panel and the jobs popover share the same card, and the card stays in sync with the current workspace.\n- New **`background_job`** tool so the agent can start long-running shell commands that appear in the Environment card and keep running after the turn. Agent-started jobs run with pi's configured Bash shell (including Git Bash on Windows); the UI's New background command remains available.\n- Added a `get_tools` bridge diagnostic command for active/registered tool names.\n- The Android WebView client is now attached to the v1.2 release as `AppelloHarness-1.2.apk` (debug-signed, Android 8.0+), with a SHA-256 sidecar.\n\n## 1.1\n\n- Long sessions stay responsive: the newest 60 messages render initially with a **Load earlier messages** button, repeated history broadcasts from other tabs are ignored, history rendering is batched, and embedded images lazy-load. The 4.3 MB test session dropped from 38,370 DOM nodes with a 9 s stall to about 1,100 nodes with a max 80 ms long task.\n- Conversation timeline: small ticks down the left edge of the chat mark user turns. Hovering or focusing a tick shows a preview card with the prompt and assistant reply excerpt; clicking jumps to that turn, and the active tick is highlighted.\n- Queue panel upgrades: multiple queued messages now live in one collapsible **N queued messages** panel with image thumbnails, inline edit (Enter saves, Esc cancels), delete and steer/send actions. Auto-send continues through the queue in order, and the usage pill sits above the queue instead of overlapping it.\n\n## 1.0\n\n- Web composer queue: replies sent while a turn is running are queued above the composer; steer one (↑), steer all (Ctrl/Cmd+Enter), delete one, or let them run automatically after the current turn. Resizing panels is also throttled to animation frames and GPU-heavy blur/shadow/gradient effects were removed. The usage pill now always shows the full set of counters, using zeros until a session records usage, so its layout no longer collapses in fresh sessions.\n- Rebranded to Appello Harness: new Appello logo mark, refreshed wordmark and badge, redesigned quick-tools panel, Appello Android launcher icon and APK label. Tagline is now \"Remote Harness for Pi Coding Agent\"; the brain emoji was removed from thinking blocks.\n- Dynamic local model discovery: `product/extensions/local-models.ts` registers\n  the Ollama provider with `refreshModels`; `models.json` ships empty and the\n  bridge refreshes catalogs before listing models in the web UI.\n- Sanitized portable export (`portable/export_harness.py`) with secret scanning,\n  path/username placeholders, manifest + SHA-256 sidecar, optional AES-256 zip.\n- Windows installer: PowerShell installer/uninstaller + single-file\n  `AppelloHarness-Setup-<version>.exe` with embedded payload.\n- Git repository layout (README, LICENSE, VERSION, `.gitignore`, release workflow).\n- Release workflow bootstraps a pinned pi runtime (1.8.0) and the pinned\n  extension packages (`tools/ci-bootstrap-pi.ps1`), so tags build the installer\n  on GitHub Actions. Sanitized config templates (settings, pi-crew, compactor)\n  live in `product/config/`.\n- GitHub Pages landing page in `docs/` (SEO meta tags, Open Graph card,\n  SoftwareApplication + FAQPage JSON-LD, robots.txt, sitemap.xml, llms.txt)\n  and sanitized product screenshots rendered from a demo bridge with sample data.\n- Earlier work included in 1.0: pi-remote bridge with SSE, background jobs\n  that survive reloads, crew panel with clear, Agent teamwork on/off switch,\n  auto-continue extension, 9:16 Android WebView client.\n\n## 0.1.0\n\n- Initial pi-remote bridge, web UI and Android client.\n", source: "https://github.com/Darktenebr01/appello-harness/blob/main/CHANGELOG.md" });
      case "get_theme": return respond("get_theme", demoTheme());
      case "get_themes": return respond("get_themes", { themes: DEMO_THEMES, current: demoTheme() });
      case "get_scoped_models": return respond("get_scoped_models", { scoped: [] });
      case "get_tree": return respond("get_tree", { entries: [] });
      case "get_settings": return respond("get_settings", { settings: settingsObject() });
      case "get_settings_state": return respond("get_settings_state", settingsSnapshot());
      case "get_tools": return respond("get_tools", { active: ["bash", "read", "write", "edit", "background_job", "goal_complete", "automation_create"], all: ["bash", "read", "write", "edit", "background_job", "goal_complete", "automation_create"] });
      case "get_available_models": return respond("get_available_models", { models: availableModels() });
      case "get_available_thinking_levels": return respond("get_available_thinking_levels", { levels: ["off", "minimal", "low", "medium", "high", "xhigh"] });
      case "get_session_stats": return respond("get_session_stats", { stats: { contextTokens: state.usage.contextTokens, contextWindow: state.usage.contextWindow } });
      case "set_model":
        refreshModelSelection(String(rec.provider || ""), String(rec.modelId || ""));
        return respond("set_model", null);
      case "cycle_model": {
        const models = availableModels();
        const idx = models.findIndex((m) => m.provider === state.model.provider && m.id === state.model.id);
        if (idx >= 0 && models.length) {
          const next = models[(idx + 1) % models.length];
          refreshModelSelection(next.provider, next.id);
        }
        return respond("cycle_model", null);
      }
      case "set_thinking_level":
        state.thinkingLevel = String(rec.level || "high");
        broadcast({ type: "thinking_level_select", level: state.thinkingLevel });
        return respond("set_thinking_level", null);
      case "cycle_thinking_level": {
        const levels = ["off", "minimal", "low", "medium", "high", "xhigh"];
        const i = levels.indexOf(state.thinkingLevel);
        state.thinkingLevel = levels[(i + 1 + levels.length) % levels.length];
        broadcast({ type: "thinking_level_select", level: state.thinkingLevel });
        return respond("cycle_thinking_level", null);
      }
      case "set_teamwork":
        state.teamwork = !!rec.enabled;
        broadcast({ type: "teamwork", enabled: state.teamwork });
        return respond("set_teamwork", { ok: true });
      case "set_theme": {
        const found = DEMO_THEMES.find((t) => t.name === rec.name);
        if (!found) return respond("set_theme", { success: false, error: "unknown theme" }, false);
        demoThemeName = found.name;
        broadcast({ type: "theme_changed", ...found });
        return respond("set_theme", { success: true, ...found });
      }
      case "set_goal":
        state.goal = {
          text: String(rec.text || "").trim(), paused: false, achieved: false,
          createdAt: rec.text ? Date.now() : null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "",
        };
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("set_goal", null);
      case "pause_goal":
        state.goal.paused = !!rec.paused;
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("pause_goal", null);
      case "clear_goal":
        state.goal = { text: "", paused: false, achieved: false, createdAt: null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "" };
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("clear_goal", null);
      case "prompt": {
        const text = String(rec.message || "");
        if (text.startsWith("!&")) {
          startJob(text.slice(2).trim());
        } else if (text.startsWith("!")) {
          const command = text.slice(1).trim();
          broadcast({ type: "bash_result", command, output: demoBash(command), code: 0 });
        } else if (text === "/reload") {
          /* simulated reload: nothing to do */
        } else {
          queueUserPrompt(cleanDemoPrompt(rec.message || ""));
        }
        return respond("prompt", null);
      }
      case "prompt_image":
        return respond("prompt_image", null);
      case "abort":
        abortTurn();
        return respond("abort", null);
      case "job_start": {
        const command = String(rec.command || "").trim();
        if (!command) return respond("job_start", null, false);
        const job = startJob(command, rec.cwd ? String(rec.cwd) : undefined);
        return respond("job_start", publicJob(job));
      }
      case "job_list":
        return respondLater("job_list", { jobs: [...jobs.values()].map(publicJob), nonce: rec.nonce, scope: "all" }, 260);
      case "job_kill": {
        const job = jobs.get(String(rec.id || ""));
        if (job && job.status === "running") {
          job.status = "killed";
          job.code = null;
          job.endedAt = Date.now();
          broadcast({ type: "job_exited", id: job.id, code: null, status: "killed", endedAt: job.endedAt, output: job.output });
        }
        return respond("job_kill", null);
      }
      case "job_clear": {
        const gone = [];
        for (const [id, job] of [...jobs.entries()]) {
          if (job.status === "running") continue;
          jobs.delete(id);
          gone.push(id);
        }
        if (gone.length) broadcast({ type: "job_cleared", ids: gone });
        return respond("job_clear", { jobs: [...jobs.values()].map(publicJob), scope: "all" });
      }
      case "get_compact_thresholds":
        return respond("get_compact_thresholds", { ok: true, ...compactThresholdState });
      case "set_compact_threshold": {
        const provider = String(rec.provider || "").trim();
        const modelId = String(rec.modelId || "").trim();
        const key = provider && modelId ? provider + "/" + modelId : "";
        if (!key) return respond("set_compact_threshold", { ok: false, error: "Active model is unknown." }, false);
        const clear = rec.threshold === null || rec.threshold === undefined || rec.threshold === "" || rec.threshold === "default";
        let value = null;
        if (!clear) {
          const n = Number(rec.threshold);
          if (!Number.isFinite(n) || Math.round(n) !== n || n < compactThresholdState.min || n > compactThresholdState.max) {
            return respond("set_compact_threshold", { ok: false, error: "Threshold must be a whole number from " + compactThresholdState.min + " to " + compactThresholdState.max + "." }, false);
          }
          value = n;
        }
        if (clear) delete compactThresholdState.modelThresholds[key];
        else compactThresholdState.modelThresholds[key] = value;
        const state = { ...compactThresholdState, modelThresholds: { ...compactThresholdState.modelThresholds } };
        broadcast({ type: "compact_thresholds", ...state });
        return respond("set_compact_threshold", { ok: true, key, threshold: value, ...state });
      }
      case "new_session":
        newSession();
        return respond("new_session", null);
      case "switch_session": {
        const file = String(rec.file || "");
        if (!switchSession(file)) return respond("switch_session", null, false);
        return respond("switch_session", null);
      }
      case "rename_session": {
        const s = currentSession();
        const name = String(rec.name || "").trim();
        if (s) {
          s.name = name;
          s.mtime = Date.now();
          broadcast({ type: "session_renamed", file: s.file, name });
          syncSessionChrome();
        }
        return respond("rename_session", null);
      }
      case "delete_session": {
        const file = String(rec.file || "");
        const idx = sessions.findIndex((s) => s.file === file);
        if (idx >= 0) {
          sessions.splice(idx, 1);
          messagesBySession.delete(file);
          if (currentSessionFile === file) {
            currentSessionFile = (sessions[0] && sessions[0].file) || CURRENT_SESSION_FILE;
            syncSessionChrome();
            broadcast({ type: "session_switched", file: currentSessionFile });
          }
          broadcast({ type: "session_deleted", file });
        }
        return respond("delete_session", null);
      }
      case "save_provider": return saveProvider(rec);
      case "set_api_key": return setApiKey(rec);
      case "delete_provider": return deleteProvider(rec);
      case "fetch_provider_models": return fetchProviderModels(rec);
      case "open_config_file": return openConfigFile(rec);
      case "open_path":
        return respond(type, { ok: true, path: String(rec.path || ""), reveal: !!rec.reveal });
      case "open_folder":
      case "open_terminal":
      case "open_url":
      case "trust":
      case "compact":
      case "fork":
      case "navigate_tree":
      case "quit":
      case "extension_ui_response":
        return respond(type, null);
      case "add_workspace": {
        const name = String(rec.name || "").trim();
        const path = String(rec.path || "").trim();
        if (!name || !path) return respond(type, { ok: false, error: "Name and path are both required" }, false);
        if (!workspaces.some((w) => w.name === name && normPath(w.path) === normPath(path))) workspaces.push({ name, path });
        return respond(type, { ok: true, name, path });
      }
      case "remove_workspace": {
        const name = String(rec.name || "").trim();
        const i = workspaces.findIndex((w) => w.name === name);
        if (i >= 0) workspaces.splice(i, 1);
        return respond(type, { ok: true, name });
      }
      case "pick_folder":
        return respond(type, { path: WORKSPACE_PATH });
      default:
        return respond(type, null);
    }
  }
  function demoBash(command) {
    const c = String(command || "").trim();
    const low = c.toLowerCase();
    if (low === "ls" || low === "dir" || low === "ls -la") {
      return "src\npackage.json\nREADME.md\nhealth-report.txt";
    }
    if (low === "pwd") return WORKSPACE_PATH;
    if (low === "git status" || low === "git status --short") return "On branch main\nnothing to commit, working tree clean";
    if (low === "node -v") return "v22.19.0";
    if (low === "npm -v") return "10.9.2";
    if (low.startsWith("echo ")) return c.slice(5);
    if (low === "npm test" || low === "npm test -- --watch=false") return "> health-api@1.2.0 test\n> node --test\n\n✔ GET /health returns 200\n✔ returns uptime field\n✔ 404 for unknown routes\n\n3 passing";
    if (low.startsWith("cat ")) {
      const p = c.slice(4).trim().replace(/^["']|["']$/g, "");
      return fileContents.get(p) || fileContents.get(WORKSPACE_PATH + "\\" + p) || "(demo: file not found)";
    }
    return "(demo) ran: " + c;
  }

  // ---------------------------------------------------------------------------
  // HTTP + SSE shims
  // ---------------------------------------------------------------------------
  window.EventSource = DemoEventSource;
  window.fetch = function demoFetch(input, init) {
    const raw = typeof input === "string" ? input : (input && input.url) || "";
    let url;
    try { url = new URL(raw, location.href); } catch { return realFetch ? realFetch(input, init) : Promise.reject(new Error("bad url")); }
    const local = location.protocol === "file:" || url.origin === location.origin;
    if (!local) return realFetch ? realFetch(input, init) : Promise.reject(new Error("demo is offline"));
    const p = url.pathname;
    if (p === "/cmd" && String((init && init.method) || "GET").toUpperCase() === "POST") {
      let rec = {};
      try { rec = JSON.parse(String((init && init.body) || "{}")); } catch { rec = {}; }
      setTimeout(() => {
        try { handleCommand(rec); } catch (err) {
          console.error("demo command error", err);
          respond(rec && rec.type, { error: String((err && err.message) || err) }, false);
        }
      }, 5);
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    if (p === "/sessions") return Promise.resolve(jsonResponse({ sessions: sessionsForApi(), workspaces: workspaces.slice() }));
    if (p === "/version") return Promise.resolve(jsonResponse({ version: VERSION }));
    if (p === "/files") return Promise.resolve(jsonResponse(filesPayload(url.searchParams.get("dir"))));
    if (p === "/file") {
      const path = url.searchParams.get("path") || "";
      const text = fileContents.get(path);
      return Promise.resolve(jsonResponse(text == null ? { text: null } : { text }));
    }
    if (p === "/export") return Promise.resolve(textResponse(exportMarkdown(), "text/markdown"));
    if (p === "/upload-file") {
      const name = url.searchParams.get("name") || "upload.bin";
      return Promise.resolve(jsonResponse({ ok: true, name, path: WORKSPACE_PATH + "\\" + name }));
    }
    if (p === "/history") return Promise.resolve(jsonResponse({}));
    return Promise.resolve(jsonResponse({ error: "Demo endpoint not available: " + p }, 404));
  };
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest("a[href='/export']");
    if (!a) return;
    e.preventDefault();
    const blob = new Blob([exportMarkdown()], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "appello-demo-session.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, true);

  // Start the simulated background jobs after all helpers exist.
  seedJobs();
})();
