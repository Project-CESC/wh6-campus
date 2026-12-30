// 共建面板:楼栋(认领、下载、上传)、审核、成员。
export function createCollab(ctx) {
  const { api, account, say, el, btn, danger, thumb, nameOf, banner, button, preview } = ctx;
  const is = { get owner() { return account.role === 'owner'; } }; // 访客当场填了码,身份会变
  const get = async (u) => (await api(u)).json();
  const post = async (u, body) => (await api(u, body)).json();
  const hint = (textContent) => el('p', { className: 'hint', textContent });
  const tag = (textContent, cls = '') => el('span', { className: `tag ${cls}`, textContent });
  const MB = (n) => `${(n / 1e6).toFixed(1)} MB`;
  const wan = (n) => (n >= 1e4 ? `${(n / 1e4).toFixed(1)} 万面` : `${n} 面`);
  let data = null, people = null, waiting = 0, opened = null, issued = null;
  const busy = new Map(); // 楼 -> 正在做什么
  const boxes = new Map(); // 展开的版本、脚本对比:面板重画时留着,不然刚点开就没了
  const keep = (key) => { if (!boxes.has(key)) boxes.set(key, el('div', {})); return boxes.get(key); };

  // 按钮:点了就灰掉,出错把原因说出来
  const run = (label, fn, cls = 'plain') => {
    const b = btn(label, async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { say(e.message); b.disabled = false; }
    }, cls);
    return b;
  };
  async function refresh() {
    if (account.role === 'visitor') return;
    try {
      data = await get('/api/parts');
      waiting = data.waiting;
      if (is.owner && ctx.tab === 'people') people = await get('/api/users');
    } catch (e) { say(e.message); }
    badge();
    ctx.render();
  }
  function badge() {
    const n = is.owner ? ctx.queue.length + waiting : 0;
    button.textContent = n ? `批注/改 (${n})` : '批注/改';
  }
  async function save(res, name) {
    const a = el('a', { href: URL.createObjectURL(await res.blob()), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ------------------------------------------------------------ 楼栋
  function look(p) { // 升到楼前半空,正对着它
    const [x0, , z0, x1, h, z1] = p.box;
    const w = Math.max(x1 - x0, 20);
    ctx.goto({ x: (x0 + x1) / 2, y: Math.max(-18, -z1 - w * 0.7), yaw: 0, pitch: -0.12, up: Math.min(30, h * 0.6), third: false });
    void z0;
  }
  function submission(m, part) {
    const s = { pending: ['等站长审', 'go'], approved: [m.type === 'glb' ? (part?.live === m.id ? '现在用的' : '通过过') : '已收下', 'go'], rejected: ['被退回', 'no'], withdrawn: ['收回了', ''] }[m.status];
    const out = keep(`m${m.id}`);
    return el('article', {},
      el('header', {}, `${m.type === 'glb' ? '模型' : '脚本'} ${m.id} · ${m.name} · ${m.time.slice(5)} `, tag(s[0], s[1])),
      m.text && el('p', { textContent: m.text }),
      m.reply && el('p', { className: 'warn', textContent: `站长说:${m.reply}` }),
      m.type === 'glb' && hint(`${wan(m.info.tris)}(原来 ${wan(m.was)}),${m.info.textures} 张贴图,网页要多下 ${MB(m.info.sizeLo)}`),
      ...(m.info?.notes || []).map((t) => el('p', { className: 'warn', textContent: t })),
      m.changes && hint(m.changes.map((c) => `${c.name} +${c.add} −${c.del}`).join(',')),
      m.risky?.length ? el('p', { className: 'warn', textContent: `有 ${m.risky.length} 行不像在建模型,看仔细再收` }) : null,
      m.images?.length ? el('div', { className: 'thumbs' }, ...m.images.map(thumb)) : null,
      el('div', { className: 'row' },
        m.type === 'glb' && m.status !== 'withdrawn' && btn('进去看', () => { location.search = `?preview=${m.id}`; }, 'plain'),
        m.type === 'script' && (is.owner || m.by === account.id) && btn('看改了哪些', async () => { try { out.replaceChildren(...(out.childElementCount ? [] : await showDiff(m))); } catch (e) { say(e.message); } }, 'plain'),
        m.status === 'pending' && m.by === account.id && !is.owner && danger('收回', () => act(m, 'withdraw')),
        ...(m.status === 'pending' && is.owner ? judge((what, reply) => act(m, what, reply), m.type === 'glb' ? '通过,换上' : '收下') : []),
        is.owner && m.type === 'glb' && m.status === 'approved' && part && part.live !== m.id && run('换回这一版', async () => { await post(`/api/parts/${m.part}/live`, { model: m.id }); await refresh(); })),
      out);
  }
  async function act(m, what, reply) {
    await post(`/api/models/${m.id}`, { act: what, reply }).catch((e) => say(e.message));
    await refresh();
  }
  async function showDiff(m) {
    const { files } = await get(`/api/models/${m.id}/diff`);
    return files.flatMap((f) => [el('p', { textContent: f.name }),
      el('pre', {}, ...f.lines.slice(0, 600).map((l) => el('div', { className: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '', textContent: l })))]);
  }
  // 通过 / 退回(可以写原因)
  function judge(fn, yes = '通过') {
    const why = el('input', { type: 'text', className: 'sign', maxLength: 200, placeholder: '退回的话,写一句为什么' });
    return [why, run(yes, () => fn('approve', why.value), ''), run('退回', () => fn('reject', why.value))];
  }

  function partCard(p) {
    const mineClaim = p.claim?.by === account.id, subs = data.items.filter((m) => m.part === p.id), wait = subs.filter((m) => m.status === 'pending').length;
    const state = busy.get(p.id);
    const head = el('header', {}, `${p.name} · ${wan(p.tris)} `, p.claim && tag(mineClaim ? '你在弄' : `${p.claim.name} 在弄`, mineClaim ? 'go' : ''), ' ', p.live ? tag('同学精修版') : '', ' ', wait ? tag(`${wait} 份待审`, 'go') : '');
    const more = btn(opened === p.id ? '收起' : '展开', () => { opened = opened === p.id ? null : p.id; ctx.render(); }, 'plain');
    if (opened !== p.id) return el('section', {}, head, el('div', { className: 'row' }, btn('去看', () => look(p), 'plain'), more));
    const note = el('input', { type: 'text', className: 'sign', maxLength: 200, placeholder: '改了什么,依据是什么' });
    const file = el('input', { type: 'file', accept: '.glb,model/gltf-binary', hidden: true });
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      busy.set(p.id, `正在传 ${MB(f.size)},传完还要检查一两分钟,别关页面`);
      ctx.render();
      try {
        const { item } = await post(`/api/parts/${p.id}/upload?note=${encodeURIComponent(note.value)}`, new Blob([f]));
        say(`“${p.name}”传好了${is.owner ? '' : ',等站长审'}`);
        for (const t of item.info.notes) say(t);
      } catch (e) { busy.set(p.id, `没收下:${e.message}`); ctx.render(); setTimeout(() => { busy.delete(p.id); ctx.render(); }, 30000); return; }
      busy.delete(p.id);
      refresh();
    };
    const canUp = is.owner || mineClaim;
    return el('section', {}, head,
      el('div', { className: 'row' }, btn('去看', () => look(p), 'plain'),
        account.role !== 'guest' && !p.claim && run('我来弄', async () => { await post(`/api/parts/${p.id}/claim`, { act: 'claim' }); await refresh(); }, ''),
        (mineClaim || (is.owner && p.claim)) && danger('放掉', async () => { await post(`/api/parts/${p.id}/claim`, { act: 'release' }).catch((e) => say(e.message)); refresh(); }), more),
      account.role !== 'guest' && el('div', { className: 'row' },
        run('下载模型', async () => { say('正在取模型,第一次要等半分钟'); await save(await api(`/api/parts/${p.id}/download`), `${p.id}.glb`); ctx.render(); }),
        p.live ? run('下载原版', async () => { await save(await api(`/api/parts/${p.id}/download?base=1`), `${p.id}-base.glb`); ctx.render(); }) : null,
        is.owner && p.live ? danger('换回原版', async () => { await post(`/api/parts/${p.id}/live`, { model: 0 }).catch((e) => say(e.message)); refresh(); }) : null),
      state ? el('p', { className: 'warn', textContent: state }) : canUp && el('div', { className: 'composer' }, note, btn('传改好的 .glb', () => file.click()), file),
      !canUp && account.role !== 'guest' && hint('认领之后才能传,免得两个人改同一栋。'),
      ...subs.map((m) => submission(m, p)));
  }
  function partsTab() {
    if (!data) return [hint('正在读楼栋清单……')];
    if (!data.ready) return [hint('服务器刚启动,楼栋清单还在整理,一两分钟后再来。')];
    return [
      hint('认领一栋,下载模型,用 Blender 改完再传回来。改的时候别挪原点,单位是米。'),
      ...data.parts.map(partCard),
      hint('换了模型之后,走路时的墙和台阶还按原来的算。'),
      account.role !== 'guest' && agentBox(),
    ];
  }

  // ------------------------------------------------------------ 让自己的 AI 帮忙
  function agentBox() {
    const out = el('div', {});
    return el('section', {}, el('header', { textContent: '让你的 AI 帮忙改' }),
      hint('给它单独发一个码。它交的东西记在你名下,一样要站长审。'),
      el('div', { className: 'row' },
        run('发一个 AI 码', async () => {
          const { code } = await post('/api/my/agent', {});
          const text = `请先读 ${location.origin}/ai.md,按里面的说明帮我完善校园模型。\n我的 AI 码:${code}`;
          out.replaceChildren(el('code', { textContent: text, style: 'white-space: pre-wrap' }), copy(text), hint('只显示这一次。再发一个,旧的就作废。'));
          return Promise.reject(new Error('AI 码发好了'));
        }),
        danger('停掉 AI 码', async () => { await post('/api/my/agent', { off: true }).catch((e) => say(e.message)); out.replaceChildren(hint('停掉了。')); })), out);
  }
  const copy = (text) => run('复制', async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      const t = el('textarea', { value: text });
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    throw new Error('复制好了');
  });

  // ------------------------------------------------------------ 审核
  function reviewTab() {
    const parts = data?.items.filter((m) => m.status === 'pending') || [];
    const out = [];
    for (const p of ctx.queue) {
      const s = p.state, what = s.kind === 'add' ? nameOf(s.item) : nameOf(s.targets[0]?.object);
      const verb = s.status === 'deleted' ? '撤掉' : s.hidden ? '删掉' : { move: '修改', copy: '复制', add: '新增' }[s.kind];
      const on = ctx.trial?.id === p.id;
      const decide = async (act, reply) => {
        ctx.tryOut(null);
        await post(`/api/proposals/${p.id}`, { act, reply, force: p.warn.length > 0 });
        await ctx.reload();
        badge();
      };
      out.push(el('article', {},
        el('header', { textContent: `${p.name} · ${verb} · ${what}${s.targets.length > 1 ? ` 等 ${s.targets.length} 块` : ''}${p.rec ? ` · 改的是 #${p.rec}` : ''}` }),
        s.text && el('p', { textContent: s.text }),
        s.before || s.after || s.images?.length ? el('div', { className: 'thumbs' }, ...[s.before, s.after, ...(s.images || [])].filter(Boolean).map(thumb)) : null,
        ...p.warn.map((t) => el('p', { className: 'warn', textContent: t })),
        el('div', { className: 'row' },
          btn(on ? '看改之前' : '去看改之后', () => { if (on) ctx.tryOut(null); else if (ctx.tryOut(p).missing) say('模型变了,这处对不上'); ctx.render(); }, on ? 'on' : 'plain'),
          ...judge(decide))));
    }
    out.push(...parts.map((m) => submission(m, data.parts.find((p) => p.id === m.part))));
    if (!out.length) out.push(hint('没有要审的。'));
    else if (ctx.queue.length > 1) {
      const names = [...new Set(ctx.queue.map((p) => p.name))];
      out.unshift(el('div', { className: 'row' }, ...names.slice(0, 6).map((n) => {
        const list = ctx.queue.filter((p) => p.name === n && !p.warn.length);
        return list.length > 1 && danger(`${n} 的 ${list.length} 处全通过`, async () => {
          for (const p of list) await post(`/api/proposals/${p.id}`, { act: 'approve' }).catch((e) => say(e.message));
          await ctx.reload();
          badge();
        });
      }).filter(Boolean)));
    }
    if (ctx.trash.length) {
      out.push(el('h3', { textContent: `撤掉的(${ctx.trash.length})` }), ...ctx.trash.slice(0, 20).map((r) => {
        const log = keep(`r${r.id}`);
        return el('article', {}, el('header', { textContent: `#${r.id} · ${r.kind === 'add' ? nameOf(r.item) : nameOf(r.targets[0]?.object)} · ${r.author}` }), btn('找回来', () => versions(r, log), 'plain'), log);
      }));
    }
    return out;
  }
  // 一处改动的历史版本;站长能退回任何一版
  async function versions(r, box) {
    if (box.childElementCount) { box.replaceChildren(); return; }
    let h;
    try { h = await get(`/api/records/${r.id}/history`); } catch (e) { say(e.message); return; }
    const back = (rev, label) => is.owner && danger(label, async () => {
      await post(`/api/records/${r.id}/rollback`, { rev }).catch((e) => say(e.message));
      box.replaceChildren();
      await ctx.reload();
    });
    box.replaceChildren(...h.revs.toReversed().map((v) => el('div', { className: 'row' },
      hint(`第 ${v.rev} 版 · ${v.name} · ${v.time.slice(5)}${v.ok ? ` · ${v.ok} 通过` : ''}${/^back/.test(v.act) ? ` · 退回到第 ${v.act.slice(4)} 版` : ''}${v.status === 'deleted' ? ' · 撤掉' : ''}`),
      v.rev !== h.rev && v.status !== 'deleted' && back(v.rev, '退回这版'))), el('div', { className: 'row' }, hint('最开始的样子'), back(0, '全部撤掉')));
  }

  // ------------------------------------------------------------ 成员
  const linkOf = (code) => `${location.origin}/#code=${code}`;
  function peopleTab() {
    if (!people) return [hint('正在读成员……')];
    const names = el('textarea', { rows: 3, placeholder: '一行一个名字' });
    const role = el('select', {}, ...Object.entries(people.roles).map(([value, textContent]) => el('option', { value, textContent })));
    role.value = 'editor';
    const out = [names, el('div', { className: 'row' }, role, run('发码', async () => {
      const r = await post('/api/users', { names: names.value.split(/[\n,,、]/), role: role.value });
      issued = r.made;
      for (const f of r.failed) say(`${f.name}:${f.why}`);
      await refresh();
    }, ''))];
    if (issued?.length) {
      const text = issued.map((x) => `${x.name}:${linkOf(x.code)}`).join('\n');
      out.push(el('section', {}, el('header', { textContent: '新发的码,只显示这一次' }), el('code', { textContent: text, style: 'white-space: pre-wrap' }), el('div', { className: 'row' }, copy(text), btn('收好了', () => { issued = null; ctx.render(); }, 'plain'))));
    }
    out.push(openBox());
    if (people.guests?.length) out.push(el('section', {}, el('header', { textContent: '来过的访客' }), hint('点授权,他就成了成员:在线的当场生效,不在线的下次打开网页自动登录,不用发码。名字是他自己填的,先问清楚是谁。'), ...people.guests.map(guestCard)));
    out.push(...people.users.map((u) => {
      const pick = el('select', { disabled: u.disabled }, ...Object.entries(people.roles).map(([value, textContent]) => el('option', { value, textContent })));
      pick.value = u.role;
      const set = async (body) => { try { await post(`/api/users/${u.id}`, body); } catch (e) { say(e.message); } await refresh(); };
      pick.onchange = () => set({ role: pick.value });
      return el('article', { className: u.disabled ? 'done' : '' },
        el('header', { textContent: `${u.name}${u.disabled ? ' · 已停用' : ''}${u.agent ? ' · 有 AI 码' : ''}${u.id === account.id ? ' · 你' : ''}` }),
        el('div', { className: 'row' }, pick,
          danger('换个新码', async () => {
            try { const r = await post(`/api/users/${u.id}`, { act: 'recode' }); issued = [r]; if (u.id === account.id) { localStorage.setItem('code', r.code); say('你的码换了,记下新的,然后刷新页面'); ctx.render(); return; } } catch (e) { say(e.message); }
            await refresh();
          }),
          u.id !== account.id && danger(u.disabled ? '恢复' : '停用', () => set({ disabled: !u.disabled }))));
    }));
    return out;
  }

  function openBox() { // 全部放行的开关
    const o = people.open, send = async (body) => { const r = await post('/api/guests/open', body); say(body.on ? `放行开着了${r.made ? `,已经收进来 ${r.made} 人` : ''}` : '放行关了,已经是成员的不受影响'); await refresh(); };
    if (o) return el('section', {}, el('header', { textContent: '全部放行:开着' }), hint(`起了名字进校园的人,自动变成“${people.roles[o.role]}”。${o.until.slice(5)} 自动关,这次已收 ${o.n} 人(满 ${o.max} 人也会关)。`), el('div', { className: 'row' }, run('现在关掉', () => send({ on: false }), '')));
    const role = el('select', {}, ...['editor', 'guest'].map((value) => el('option', { value, textContent: people.roles[value] }))), days = el('select', {}, ...[1, 3, 7].map((n) => el('option', { value: n, textContent: `开 ${n} 天` })));
    role.value = 'editor'; days.value = '3';
    return el('section', {}, el('header', { textContent: '全部放行:关着' }), hint('打开后,来过的和新来的,起了名字就自动变成成员,不用一个个授权。拿到网址的陌生人也一样,人齐了就关掉。'), el('div', { className: 'row' }, role, days, danger('打开', async () => { try { await send({ on: true, role: role.value, days: Number(days.value) }); } catch (e) { say(e.message); } })));
  }
  function guestCard(g) {
    const name = el('input', { value: g.name, maxLength: 12 }), role = el('select', {}, ...['editor', 'guest'].map((value) => el('option', { value, textContent: people.roles[value] })));
    name.setAttribute('aria-label', '名字'); role.value = 'editor';
    return el('article', {},
      el('header', { textContent: `${g.name}${g.online ? ' · 在线' : ''}` }),
      hint(`来过 ${g.times} 次 · 上次 ${g.last.slice(5)}${g.old ? ' · 那时还没记设备,授权后要把链接发给他' : ''}`), name,
      el('div', { className: 'row' }, role,
        run(g.old ? '授权并发码' : '授权', async () => {
          const r = await post(`/api/guests/${g.id}`, { name: name.value, role: role.value });
          issued = [r]; say(g.old ? `${r.name} 的链接在上面,发给他` : `${r.name} 已经授权${r.online ? ',当场生效' : ',下次打开自动登录'}。上面的链接可以留着给他换设备用`);
          await refresh();
        }, ''),
        danger('不显示', async () => { try { await post(`/api/guests/${g.id}`, { act: 'hide' }); } catch (e) { say(e.message); } await refresh(); })));
  }

  if (preview) {
    const part = () => data?.parts.find((p) => p.id === preview.part);
    banner.hidden = false;
    const leave = () => { location.search = ''; };
    const draw = () => banner.replaceChildren(`正在预览 ${preview.name} 改的“${part()?.name || preview.part}”`,
      ...(is.owner && preview.status === 'pending' ? [
        run('通过,换上', async () => { await post(`/api/models/${preview.id}`, { act: 'approve' }); leave(); }, ''),
        run('退回', async () => { const reply = prompt('写一句为什么(可以不写)') ?? ''; await post(`/api/models/${preview.id}`, { act: 'reject', reply }); leave(); })] : []),
      btn('看看它', () => part() && look(part()), 'plain'), btn('退出预览', leave, 'plain'));
    draw();
    refresh().then(draw);
  } else refresh();

  return {
    versions, keep,
    tabs: () => {
      const n = ctx.queue.length + waiting;
      return [['parts', '楼栋'], ...(is.owner ? [['review', n ? `审核 ${n}` : '审核'], ['people', '成员']] : [])];
    },
    render: (tab) => (tab === 'parts' ? partsTab() : tab === 'review' ? reviewTab() : peopleTab()),
    enter(tab) { if (['parts', 'review', 'people'].includes(tab)) refresh(); },
    message(m) {
      if (m.t === 'welcome') waiting = m.models || 0;
      if (m.models !== undefined && m.t === 'queue') { waiting = m.models; if (['parts', 'review'].includes(ctx.tab)) refresh(); }
      if (['parts', 'model', 'scene'].includes(m.t) && ['parts', 'review'].includes(ctx.tab)) refresh();
      badge();
    },
  };
}
