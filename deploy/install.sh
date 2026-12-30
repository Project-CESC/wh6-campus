#!/usr/bin/env bash
# 在全新的 Ubuntu 24.04 服务器上装好六中共建网站;以后更新也是跑它。用 root 运行:sudo bash install.sh
# 装什么:Node(官方二进制,核对校验和)、Caddy(系统自带源,负责 HTTPS)、本网站。装完网站只听本机,公网还打不开;
# 备案通过后运行 sudo wh6 domain 你的域名 才对外开放。
set -euo pipefail
export LC_ALL=C.UTF-8
HERE="$(cd "$(dirname "$0")" && pwd)"
APP=/opt/wh6; VAR=/var/lib/wh6
NODE_V=v22.24.0
SHA_x64=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
SHA_arm64=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
say() { echo -e "\n\033[1;32m== $*\033[0m"; }
die() { trap - ERR; echo -e "\n\033[1;31m没装成:$*\033[0m" >&2; exit 1; }
trap 'die "第 $LINENO 行出错。把上面的输出整段发给 Claude 就行,重跑一遍也没关系"' ERR

[ "$(id -u)" = 0 ] || die "要用 root 运行:sudo bash $0"
. /etc/os-release
case "$ID$VERSION_ID" in ubuntu24.04|ubuntu26.04|debian13) ;; *) die "只支持 Ubuntu 24.04,你的是 $PRETTY_NAME。去控制台重装系统,选 Ubuntu 24.04" ;; esac
[ -f "$HERE/code.tar.gz" ] || die "旁边没有 code.tar.gz,要用 push.mjs 传上来的整个文件夹"

# ---------------------------------------------------------------- 先看看这台机器上有没有别的东西
# 只看不动。发现可能冲突的就停下,说清楚是什么,由人决定;绝不覆盖别人装的东西。
say "先检查这台机器"
FOUND=(); NOTE=()
MINE=""; [ -e "$APP/current" ] && MINE=1
# Caddy 的配置还是它自带的那份(没人动过)
stock_caddy() { [ -f /etc/caddy/Caddyfile ] && [ "$(dpkg-query -W -f='${Conffiles}\n' caddy 2>/dev/null | awk '$1=="/etc/caddy/Caddyfile"{print $2}')" = "$(md5sum /etc/caddy/Caddyfile | cut -d' ' -f1)" ]; }
who_on() { ss -ltnpH "sport = :$1" 2>/dev/null | grep -o '"[^"]*"' | tr -d '"' | sort -u | paste -sd, || true; }
command -v ss >/dev/null 2>&1 || die "缺 ss 命令,先运行 apt-get install -y iproute2"
for p in 80 443; do
  if [ -n "$(ss -ltnH "sport = :$p")" ]; then
    w="$(who_on $p)"
    if [ "$w" = caddy ]; then : # 有没有别人的配置,下面单独看
    else FOUND+=("$p 端口已经被 ${w:-别的程序} 占着"); fi
  fi
done
if [ -n "$(ss -ltnH "sport = :8016")" ] && [ -z "$MINE" ]; then FOUND+=("8016 端口已经被 $(who_on 8016) 占着"); fi
for s in nginx apache2 httpd openresty; do
  # 只看程序在不在。光有 /etc/apache2 不算:Ubuntu 的 javascript-common 会留下一个空架子
  if command -v "$s" >/dev/null 2>&1 || [ -x "/usr/sbin/$s" ] || [ "$(dpkg-query -W -f='${db:Status-Status}' "$s" 2>/dev/null || true)" = installed ]; then FOUND+=("装过 $s,它和 Caddy 都要用 80 和 443"); fi
done
[ ! -d /www/server/panel ] || FOUND+=("装过宝塔面板,它会自己管 80、443 和防火墙")
[ ! -d /opt/1panel ] || FOUND+=("装过 1Panel 面板")
if [ -f /etc/caddy/Caddyfile ] && [ -z "$MINE" ] && ! grep -q '由 wh6 生成' /etc/caddy/Caddyfile; then
  stock_caddy || FOUND+=("Caddy 已经有人配置过:/etc/caddy/Caddyfile")
fi
for d in "$APP" "$VAR"; do if [ -e "$d" ] && [ ! -e "$APP/current" ] && [ ! -d "$APP/releases" ] && [ ! -d "$APP/node" ]; then FOUND+=("$d 已经存在,但不是这个网站的"); fi; done
if command -v node >/dev/null 2>&1; then NOTE+=("有 Node $(node -v 2>/dev/null)。不冲突,网站用自己单独的一份,不碰它"); fi
if command -v docker >/dev/null 2>&1; then NOTE+=("有 Docker。不冲突,网站不用它"); fi
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
  NOTE+=("系统防火墙 ufw 开着,我不改它。备案后开放时要放行 80 和 443:ufw allow 80,443/tcp")
  ufw status | grep -qE '^(22|OpenSSH)' || NOTE+=("注意:ufw 里没看到 22 端口的放行规则,断开前先确认你还能再登录")
fi
FREE="$(df -Pm / | awk 'NR==2{print $4}')"; [ "$FREE" -gt 4000 ] || FOUND+=("硬盘只剩 ${FREE} MB,至少要 4 GB")
MEM="$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)"; [ "$MEM" -gt 1500 ] || FOUND+=("内存只有 ${MEM} MB,至少要 2 GB")
for n in "${NOTE[@]:-}"; do [ -z "$n" ] || echo "  · $n"; done
if [ ${#FOUND[@]} -gt 0 ]; then
  echo "  发现这些:"; for f in "${FOUND[@]}"; do echo "  ✗ $f"; done
  die "什么都没改就停下了。把上面这几行发给 Claude,一起看怎么处理;要是服务器上没有要留的东西,最省事的是在控制台重装成 Ubuntu 24.04 再来"
fi
echo "  可以装"
NEWV="$(tar -xzOf "$HERE/code.tar.gz" package.json 2>/dev/null | grep -o '"version":"[^"]*"' | cut -d'"' -f4 || true)"
if [ -n "$MINE" ]; then OLDV="$(grep -o '"version":"[^"]*"' "$APP/current/package.json" | cut -d'"' -f4 || true)"; echo "  这台机器上现在是 ${OLDV:-不知道哪} 版,要换成 ${NEWV:-新} 版。成员、批注、改动、上传的模型都留着"; fi
if [ "${1:-}" = --check ]; then echo "只检查,没动任何东西。"; exit 0; fi

say "1/6 装系统组件"
export DEBIAN_FRONTEND=noninteractive
need=()
for p in caddy curl rsync xz-utils ca-certificates; do dpkg -s "$p" >/dev/null 2>&1 || need+=("$p"); done
if [ ${#need[@]} -gt 0 ]; then apt-get update -qq; apt-get install -y -qq "${need[@]}" >/dev/null; fi

# Caddy 一装上就会在 80 端口挂一个自己的欢迎页。备案前公网什么都不该有,所以先停掉,wh6 domain 时再开
if stock_caddy; then
  systemctl disable caddy >/dev/null 2>&1 || true
  systemctl stop caddy || true
fi

# 小内存机器给点虚拟内存,免得处理大模型时被杀
if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 3500 ] && [ "$(swapon --noheadings | wc -l)" = 0 ] && [ ! -e /swapfile ]; then
  say "加 2 GB 虚拟内存"
  (fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab) || echo "没加上,不要紧"
fi

say "2/6 装 Node $NODE_V"
if [ "$("$APP/node/bin/node" -v 2>/dev/null || true)" != "$NODE_V" ]; then
  case "$(uname -m)" in x86_64) A=x64; SHA=$SHA_x64 ;; aarch64) A=arm64; SHA=$SHA_arm64 ;; *) die "这种处理器没试过:$(uname -m)" ;; esac
  F="node-$NODE_V-linux-$A.tar.xz"
  T="$(mktemp -d)"
  GOT=""
  for U in "https://registry.npmmirror.com/-/binary/node/$NODE_V/$F" "https://nodejs.org/dist/$NODE_V/$F"; do
    if curl -fL --connect-timeout 15 --retry 2 -sS -o "$T/$F" "$U" && echo "$SHA  $T/$F" | sha256sum -c --quiet; then GOT=1; break; fi
    echo "这个下载源不行,换一个"
  done
  [ -n "$GOT" ] || die "Node 下载不了,或者校验和不对。过一会儿再跑一遍"
  mkdir -p "$T/node"
  tar -xJf "$T/$F" -C "$T/node" --strip-components=1 --no-same-owner
  mkdir -p "$APP"
  if [ -d "$APP/node" ]; then mv "$APP/node" "$APP/node.old.$(date +%s)"; fi
  mv "$T/node" "$APP/node"
  chmod 755 "$APP/node"
fi
export PATH="$APP/node/bin:$PATH"

say "3/6 放好网站"
id wh6 >/dev/null 2>&1 || useradd --system --home-dir "$VAR" --shell /usr/sbin/nologin wh6
install -d -m 755 "$APP/releases" "$VAR"
install -d -o wh6 -g wh6 -m 750 "$VAR/data" "$VAR/cache"
install -d -m 755 "$VAR/assets" "$VAR/source"
NAME="$(date +%Y%m%d-%H%M%S)"
REL="$APP/releases/$NAME"
mkdir "$REL"
tar -xzf "$HERE/code.tar.gz" -C "$REL" --no-same-owner
DEPS=""
for R in https://registry.npmmirror.com https://registry.npmjs.org; do
  if (cd "$REL" && npm ci --omit=dev --no-audit --no-fund --ignore-scripts --registry "$R" --loglevel=error); then DEPS=1; break; fi
  echo "换个下载源再试"
done
[ -n "$DEPS" ] || die "依赖没装上,过一会儿再跑一遍"
(cd "$REL" && node -e "import('sharp').then(() => import('meshoptimizer')).then(() => import('quickjs-emscripten-core')).then(() => import('@jitl/quickjs-ng-wasmfile-release-sync'))") || die "图片组件在这台机器上跑不起来"
# 场景文件换新之前,把旧的留一份(硬链接,不占地方)。新版起不来或者以后要退回,场景跟着程序一起退
KEEP=""
if [ -n "$MINE" ] && [ -f "$VAR/assets/campus_hi.glb" ]; then KEEP="$(basename "$(readlink -f "$APP/current")")"; bash "$REL/deploy/wh6" keep-scene "$KEEP"; fi
if [ -f "$HERE/assets.tar" ]; then tar -xf "$HERE/assets.tar" -C "$VAR/assets" --no-same-owner --unlink-first; fi
if [ -f "$HERE/source.tar" ]; then tar -xf "$HERE/source.tar" -C "$VAR/source" --no-same-owner --unlink-first; fi
# 布局文件以服务器上原有的为准(第一次装时从电脑里带来的原件)
if [ -n "$KEEP" ] && [ -f "$VAR/scenes/$KEEP/source/layout.json" ]; then cp -f --remove-destination "$VAR/scenes/$KEEP/source/layout.json" "$VAR/source/layout.json"; fi
chmod -R a+rX "$VAR/assets" "$VAR/source" "$REL"
for f in campus_hi.glb campus_lo.glb sky_lo.hdr ground_ao.jpg world.json sky.json; do [ -f "$VAR/assets/$f" ] || die "缺场景文件 $f"; done

say "4/6 配置"
if [ ! -f /etc/wh6.env ]; then
  install -m 640 "$REL/deploy/wh6.env" /etc/wh6.env
fi
install -m 755 "$REL/deploy/wh6" /usr/local/bin/wh6
install -m 644 "$REL/deploy/wh6.service" "$REL/deploy/wh6-backup.service" "$REL/deploy/wh6-backup.timer" /etc/systemd/system/
systemctl daemon-reload

NEW_CODE=""
if [ ! -f "$VAR/data/users.json" ]; then
  NEW_CODE="$(cd "$REL" && runuser -u wh6 -- env DATA_DIR="$VAR/data" "$APP/node/bin/node" server/admin.js owner-code)"
fi

say "5/6 换上新版并启动"
OLD="$(readlink "$APP/current" 2>/dev/null || true)"
if [ -n "$OLD" ]; then echo "先备份:$(wh6 backup)"; fi
point() { ln -sfn "$1" "$APP/current.new"; mv -T "$APP/current.new" "$APP/current"; }
point "$REL"
systemctl enable wh6.service wh6-backup.timer >/dev/null 2>&1 || true
systemctl start wh6-backup.timer
systemctl restart wh6.service || true
if ! wh6 wait; then
  wh6 logs 30 || true
  if [ -n "$OLD" ]; then point "$OLD"; mv "$REL" "$REL.bad"; if [ -n "$KEEP" ]; then wh6 use-scene "$KEEP"; fi; systemctl restart wh6.service; if wh6 wait; then die "新版起不来,已经自动换回旧版,网站照常"; else die "新版起不来,换回旧版也没起来。运行 sudo wh6 logs 看原因"; fi; fi
  die "网站没起来,上面是它的日志"
fi
# 旧版本只留最近 3 个
ls -1 /opt/wh6/releases | grep -E '^[0-9]{8}-[0-9]{6}$' | sort | head -n -3 | while read -r d; do
  if [ "/opt/wh6/releases/$d" != "$(readlink -f "$APP/current")" ]; then rm -rf -- "/opt/wh6/releases/${d:?}"; if [ -d "$VAR/scenes/$d" ]; then rm -rf -- "/var/lib/wh6/scenes/${d:?}"; fi; fi
done

find /opt/wh6/releases -mindepth 1 -maxdepth 1 -name '20*.bad' -exec rm -rf -- {} + # 没装成的那几份

say "6/6 好了"
if [ -n "$NEW_CODE" ]; then echo -e "\n    $NEW_CODE\n\n    记下来。丢了就运行 sudo wh6 owner-code 重发。"; fi
if grep -q 'reverse_proxy 127.0.0.1:8016' /etc/caddy/Caddyfile 2>/dev/null; then echo "网站已更新。"; else
cat <<'EOF'

现在公网还打不开,这是故意的,先自己看一眼。在你电脑上运行:

    ssh -L 8016:localhost:8016 登录名@这台服务器的IP

保持那个窗口开着,浏览器打开 http://localhost:8016/ 。
香港和境外的服务器:域名解析指过来以后,直接 sudo wh6 domain 你的域名
内地的服务器:要等备案号下来,再 sudo wh6 domain 你的域名 和 sudo wh6 icp "备案号"
EOF
fi
