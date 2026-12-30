// 创作工坊:开世界、公开、交审,和“怎么把 AI 接进来”。菜单和场景里的面板共用。
// 给 AI 的话:它自己知道自己的配置写在哪,不用人去分软件、改格式
export const SETUP = (u, c) => `请帮我把一个 MCP 服务器装到你自己(你正在运行的这个软件)的配置里:

- 名字:wh6
- 类型:远程 HTTP(Streamable HTTP)
- 网址:${u}
- 请求头:Authorization: Bearer ${c}

装成对我所有项目都生效的(用户级)。改配置前先看原来的内容,只加 wh6 这一项,别的不要动。上面的码等于我的钥匙,只写进这台电脑的配置里,不要提交到代码仓库,也不要发到别处。
如果你只支持本地命令、不支持网址:下载 ${u.replace(/\/mcp$/, '')}/wh6-mcp.mjs 存到我的用户文件夹,用 node 运行它,参数是上面的网址,环境变量 WH6_CODE 填上面的码(不带 Bearer)。
装好后告诉我改了哪个文件、要不要重开。能用了就调用 wh6 的 guide 确认连上。`;
const CLIENTS = [
  ['send', '直接发给 AI', '把这段整个复制,发给你电脑上的 AI(Claude Code、Codex、Cursor、Gemini 都行),它会自己装好。网页聊天版的 AI 改不了你电脑上的配置,用不了这个。', SETUP],
  ['claude', 'Claude Code', '想自己装就在电脑的终端里运行一次。之后打开 Claude Code,输入 /mcp 能看到 wh6。', (u, c) => `claude mcp add --transport http --scope user wh6 ${u} --header "Authorization: Bearer ${c}"`], // --header 要放最后,不然会把名字和网址也吞进去
  ['anti', 'Antigravity(Gemini)', '打开设置里的 MCP Servers,点 Copy Config File Path 找到 mcp_config.json,把 wh6 这一项并进去,保存后刷新。', (u, c) => JSON.stringify({ mcpServers: { wh6: { serverUrl: u, headers: { Authorization: `Bearer ${c}` } } } }, null, 2)],
  ['codex', 'Codex', '写进用户文件夹下的 .codex/config.toml,重开 Codex。', (u, c) => `[mcp_servers.wh6]\nurl = "${u}"\nhttp_headers = { Authorization = "Bearer ${c}" }`],
  ['cursor', 'Cursor', '写进用户文件夹下的 .cursor/mcp.json,在设置的 MCP 里打开开关。', (u, c) => JSON.stringify({ mcpServers: { wh6: { url: u, headers: { Authorization: `Bearer ${c}` } } } }, null, 2)],
  ['bridge', '只能填命令的', '有的软件只认本地命令,不认网址。先下载接线员(一个小脚本,要有 Node.js),再把这段里的路径换成你存的位置。', (u, c) => JSON.stringify({ mcpServers: { wh6: { command: 'node', args: ['wh6-mcp.mjs 的完整路径', u], env: { WH6_CODE: c } } } }, null, 2)],
];
export const ASK = '接上 wh6 这个 MCP 之后,先调用 guide 看说明,再用 world_create 开一个我自己的世界。你先逛一圈校园、看几张图,然后给我三个大胆的点子,我挑一个你就做。每做一步都用 view 看效果,玩法用 playtest 试跑,没报错再告诉我。';

export function createWorkshop({ get, post, origin = location.origin }) {
  let code = null, client = CLIENTS[0][0], note = '';
  return async ({ el, enter, refresh, copy }) => {
    const { worlds, limit } = await get('/api/worlds?mine=1');
    const { agent } = await get('/api/my/agent');
    const line = el('p', { class: 'err', role: 'status' });
    line.textContent = note; note = '';
    const act = (label, fn, cls = '') => {
      const b = el('button', { class: `chip ${cls}`, type: 'button', textContent: label });
      b.onclick = async () => { b.disabled = true; try { await fn(); await refresh(); } catch (e) { line.textContent = e.message; b.disabled = false; } };
      return b;
    };
    // 点两下才算数的
    const sure = (label, again, fn) => { const b = el('button', { class: 'chip', type: 'button', textContent: label }); let armed = 0; b.onclick = async () => { if (Date.now() - armed > 4000) { armed = Date.now(); b.textContent = again; setTimeout(() => { b.textContent = label; }, 4000); return; } b.disabled = true; try { await fn(); await refresh(); } catch (e) { line.textContent = e.message; b.disabled = false; } }; return b; };

    const name = el('input', { class: 'text', id: 'w-name', maxLength: 20, placeholder: '世界的名字,比如“下雪的六中”', autocomplete: 'off' });
    const about = el('input', { class: 'text', id: 'w-about', maxLength: 120, placeholder: '一句话介绍(可以以后再写)', autocomplete: 'off' });
    const STATE = { pending: '等站长审', approved: '进了主世界', withdrawn: '收回来了', rejected: '被退回' };
    const mine = el('section', { class: 'panel' }, el('h3', { textContent: `我的世界(${worlds.length}/${limit})` }), !worlds.length && el('p', { textContent: '哪栋楼不像、想加个小游戏、想给全校下场雪,都先在自己的世界里做。它跟着主世界走,只记你改过的地方。' }),
      ...worlds.map((w) => el('div', { class: 'row' },
        el('span', { textContent: w.name, title: w.name }), el('span', { textContent: [w.shared ? '同学能进' : '只有你能进', STATE[w.review?.status] && (w.review.status === 'approved' && w.review.left?.length ? `有 ${w.review.took.length} 条进了主世界` : STATE[w.review.status]), w.review?.reply && `站长说:${w.review.reply}`].filter(Boolean).join(' · ') }),
        el('button', { class: 'chip hot', type: 'button', textContent: '进去', onclick: () => enter({ world: w.id, title: w.name }) }),
        act(w.shared ? '收回来' : '公开给同学', () => post(`/api/worlds/${w.id}`, { shared: !w.shared })),
        act('交给站长', async () => { await post(`/api/worlds/${w.id}/submit`, {}); note = `“${w.name}”交上去了。站长会一条条挑:地图改动并进主世界,玩法放成一个入口。`; }),
        sure('删掉', '再点一下就删', () => post(`/api/worlds/${w.id}/delete`, {})))),
      el('div', { class: 'row' }, name, about, act('开一个新世界', async () => { await post('/api/worlds', { name: name.value, about: about.value }); }, 'hot')), line);

    const [, , how, make] = CLIENTS.find((c) => c[0] === client);
    const text = make(`${origin}/mcp`, code || '你的AI码');
    const cp = el('button', { class: 'chip hot', type: 'button', textContent: '复制', onclick: () => copy(text, cp) }), cp2 = el('button', { class: 'chip hot', type: 'button', textContent: '复制', onclick: () => copy(ASK, cp2) });
    const local = /^https?:\/\/(localhost|127\.)/.test(origin);
    const ai = el('section', { class: 'panel' }, el('h3', { textContent: '把你的 AI 接进来' }),
      el('p', { textContent: '它会用自己的一个码,能看校园、搭东西、写玩法、换天气和画风。它只动得了你的世界,公开给同学要你来点,进主世界要站长来挑。' }),
      el('div', { class: 'row' }, code ? el('pre', { textContent: code }) : el('span', { textContent: agent ? '已经发过一个' : '还没有码' }),
        act(agent ? '换一个新码' : '给 AI 发个码', async () => { code = (await post('/api/my/agent', {})).code; }, code ? '' : 'hot'), agent && act('停用', async () => { await post('/api/my/agent', { off: true }); code = null; })),
      code && el('p', { textContent: '只显示这一次。它等于你的一把钥匙,别发到群里。' }),
      el('h3', { textContent: '装到你的 AI 上' }),
      el('div', { class: 'tabs' }, CLIENTS.map(([id, t]) => el('button', { class: `chip ${id === client ? 'on' : ''}`, type: 'button', textContent: t, onclick: () => { client = id; refresh(); } }))),
      el('p', { textContent: how }), client === 'bridge' && el('p', {}, el('a', { href: '/wh6-mcp.mjs', download: 'wh6-mcp.mjs', textContent: '下载接线员 wh6-mcp.mjs', style: 'color:inherit' })),
      el('pre', { textContent: text }), el('div', { class: 'row' }, cp, !code && el('span', { textContent: '先发个码,这里会自动填上。', style: 'width:auto' })),
      local && el('p', { textContent: '现在这个网址只有这台电脑连得上,AI 也得在这台电脑上。', style: 'margin-top:12px' }),
      el('h3', { textContent: '装好以后,把这段发给它', style: 'margin-top:18px' }), el('pre', { textContent: ASK }), el('div', { class: 'row' }, cp2));
    return [mine, ai];
  };
}
