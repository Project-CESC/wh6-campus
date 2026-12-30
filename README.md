# 六中校园 · 共建网站

在浏览器里走进一座三维校园,和同学联机逛、写批注、动手改、做小玩法。学生自己做的项目,不是学校官方网站。

- **联机**:看得到彼此走动,可以聊天。
- **共建**:写批注、挪东西、换楼栋模型,站长审核后生效,可以退回旧版。
- **平行世界**:每个人能开自己的分支,用一小段脚本做玩法,合并进主世界。
- **AI 能接进来**:自带 MCP 接口,能直接改楼的建模(加楼、拆楼、做内饰走廊),也能下载模型改完再传回来,见 `public/ai.md` 和 `public/play.md`。

网页用 three.js,服务器是 Node.js,数据存成普通文件,不用数据库。

## 跑起来

要 Node.js 22 以上。

```
npm ci
npm test
```

校园模型不在这个仓库里。团队成员把私有的 `wh6-campus-model` 也 clone 下来,放在旁边,然后:

```
node tools/get-model.mjs
node deploy/push.mjs --local
```

第一次运行会显示一个站长码,记下来,打开提示的网址就能进。没有模型时网站开不了校园,但大部分测试照样能跑。想换成自己的场景,要准备的文件见 `deploy/pack.mjs` 开头的 `NEED`。

装到服务器上看 [部署说明.md](部署说明.md)。一起改看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 目录

| 目录 | 内容 |
|---|---|
| `public/` | 网页:`main.js` 主循环和联机,`studio.js` 批注和改场景,`collab.js` 楼栋、审核、成员,`play/` 玩法 |
| `server/` | 服务器:`server.js` 接口和联机,`users.js` 成员,`guests.js` 访客授权,`worlds.js` 平行世界 |
| `deploy/` | 打包、安装、服务器上的 `wh6` 命令 |
| `test/` | 测试 |

## 许可

代码用 [MIT](LICENSE)。three.js 和标题字体用它们各自的许可,见 `public/three/LICENSE` 和 `public/title/LICENSE-font.txt`。`public/title/` 里的校园画面和校园模型不在 MIT 范围内;校名、校徽和其他标志归各自的权利人。
