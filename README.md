# codex-projects-investment-drawdown_db
回撤跌幅看板

## 行情更新

每周六 UTC 00:00（北京时间 08:00）自动运行，GitHub 排队可能延迟。手动运行时，打开仓库 Actions → Weekly market update → Run workflow，选择 main 后执行。也可以执行 `gh workflow run update.yml --ref main`。

程序读取最新 gh-pages，按北京时间前一天为截止日。中证指数、Yahoo Finance 按重叠日期请求，新浪与上金所从归档筛选增量。新浪归档解码器来自 AKShare，许可见 vendor/LICENSE。行情来源可能延迟或休市，按标的显示实际末日。每个标的最多请求三次。上次收盘不匹配、缺少重叠报价、过期、异常日期或统计校验失败时停止整批发布。查看 Actions 失败步骤和标的，待数据源恢复后重新运行。长时间停更导致重叠日期超出归档时需先修复数据源。

只追加历史末日之后的记录，保留已有价格及缺口。中证互联网50允许仅有收盘价。沿用页面算法计算全历史和2015以来的日收盘、日内、周、月统计，默认阶段阈值为下跌15%、反弹20%。无2015年高低价的对应日内摘要保留为空。交易日按原始日线计数，不含起点、包含终点。独立复核记录保留原日期。

本地检查需要 Python 3.12、curl、Node 24，在 main 目录执行以下命令。site 为独立的发布分支副本，重算会改写其中的数据文件。

```sh
git clone --branch gh-pages --single-branch --depth 1 https://github.com/imdengwei-art/codex-projects-investment-drawdown_db.git site
python3 fetch.py
node rebuild.mjs
```
