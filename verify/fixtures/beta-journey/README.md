# 0.3.10 upgrade fixture

`workspace.json` is the workspace exported by the tagged `v0.3.10` build. `stored.json` is that build's browser state after running the workspace, including its older report databases and metrics. `calls.json` records the method, full URL, app headers and body received by the shared verify browser's synthetic API. The only header exclusions are the browser's Referer and User-Agent.

To regenerate in PowerShell, run `$env:RR_RECORD_JOURNEY = '1'`, then `node verify/cli.mjs beta-journey --base v0.3.10 --fresh`. The test seeds invented definitions into 0.3.10 and sends the calls using its normal controls. It then uses **Export workspace…**, including the fictional secret to exercise that option. It captures the saved browser profile separately. To replay, clear the variable with `Remove-Item Env:RR_RECORD_JOURNEY` and run `node verify/cli.mjs beta-journey`.

The reference groups concurrent calls in the CSV run, the two parallel branches of one flow and independent reads of each tool. Every other call is compared in send order. A case whose original request was deleted in 0.3.10 still has the complete copy that 0.3.10 saved, so it continues to send from that copy in the beta.

Import starts with an empty Runs page. The first-start path separately checks that local sends migrate, that the old report databases stay intact, and that retained metric values gain their environment in the metric key. The export contains synthetic definitions only. In ordinary use, a workspace file carries definitions and the optional environment secret values chosen at export.
