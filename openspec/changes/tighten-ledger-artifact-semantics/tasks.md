# Ledger 琛ㄨ亴璐ｉ殧绂讳笌 Artifact 璇箟鏀剁揣浠诲姟鎷嗚В

## 杩涘害

- [x] 1. 瀹¤褰撳墠 artifact 鍐欏叆鐐瑰拰 ledger 琛ㄨ亴璐?- [x] 2. 鏀剁揣 artifact 瀹炰綋涓庢湇鍔¤涔?- [x] 3. 绉婚櫎 LLM 鏅€氭憳瑕佺殑浼?artifact 鍐欏叆
- [x] 4. 绉婚櫎 Tool 鏅€氭憳瑕佺殑浼?artifact 鍐欏叆
- [x] 5. 淇濈暀 invocation ledger 涓殑鎽樿銆乷bservation 鍜?artifact refs
- [x] 6. 澧炲姞 artifact 鍑嗗叆淇濇姢
- [x] 7. 琛ュ厖鍗曞厓娴嬭瘯鍜屽洖褰掓祴璇?- [x] 8. 鏇存柊鏂囨。銆佹敞閲婂拰鍚庣画鍏煎璇存槑

## 1. 瀹¤褰撳墠 artifact 鍐欏叆鐐瑰拰 ledger 琛ㄨ亴璐?
- [x] 鎼滅储鎵€鏈?`recordArtifact(...)` 璋冪敤鐐广€?- [x] 鎼滅储鎵€鏈夌洿鎺ユ瀯閫?`ArtifactLedgerEntity` 鐨勪唬鐮併€?- [x] 纭 `recordLlmCall(...)` 鏄惁浠嶅湪鍐欏叆 `llm_response` / `inline_summary`銆?- [x] 纭 `recordToolCall(...)` 鏄惁浠嶅湪鍐欏叆 `tool_result` / `inline_summary`銆?- [x] 妫€鏌?Python runtime銆乻kill runner銆乻cript runner銆佹枃浠跺啓鍑恒€佺敤鎴蜂笂浼犵浉鍏抽摼璺槸鍚﹀凡鏈?artifact refs 鎴?generated artifact 杈撳嚭銆?- [x] 鏍囪姣忎釜鍐欏叆鐐瑰睘浜庝互涓嬪摢绫伙細
  - [x] 鐪熷疄鍙鐢?artifact銆?  - [x] invocation 鎽樿銆?  - [x] memory/context 鏁版嵁銆?  - [x] legacy/demo 鍏煎浠ｇ爜銆?
## 2. 鏀剁揣 artifact 瀹炰綋涓庢湇鍔¤涔?
- [x] 鏇存柊 `ArtifactLedgerEntity` 娉ㄩ噴锛屾槑纭?artifact 鍙〃绀哄彲澶嶇敤銆佸彲瀵诲潃鐨勮繍琛屼骇鐗┿€?- [x] 鏇存柊 `LedgerRecordingService.recordArtifact(...)` 鐨勬柟娉曟敞閲婃垨灞€閮ㄥ懡鍚嶏紝浣撶幇 artifact ledger 涓嶆槸 invocation 鎽樿鍓湰銆?- [x] 濡傛湁蹇呰锛岃ˉ鍏?artifact 绫诲瀷甯搁噺鎴栨灇涓撅紝浼樺厛琛ㄨ揪鐪熷疄浜х墿绫诲瀷銆?- [x] 濡傛湁蹇呰锛屾爣璁颁互涓嬬被鍨嬩负绂佹鏂板啓鍏ユ垨 legacy锛?  - [x] `llm_response`
  - [x] `tool_result`
  - [x] `inline_summary`
- [x] 淇濇寔瀛楁鏀瑰姩杞婚噺锛岄櫎闈炲疄鐜伴樁娈电‘璁ょ己瀛楁闃荤鍚庣画姝ｅ紡 artifact 娴佺▼銆?
## 3. 绉婚櫎 LLM 鏅€氭憳瑕佺殑浼?artifact 鍐欏叆

- [x] 鍦?`recordLlmCall(...)` 涓繚鐣?`llm_invocation_ledger` 鍐欏叆銆?- [x] 淇濈暀 LLM request summary銆乺esponse summary銆乵odel銆乼oken銆乴atency銆乻tatus銆乪rror銆乪xt 绛夊瓧娈点€?- [x] 绉婚櫎鎴栫鐢ㄨ嚜鍔ㄥ垱寤?`artifactType=llm_response` 鐨?artifact 閫昏緫銆?- [x] 纭鏅€?LLM 鍝嶅簲涓嶄細鍐嶄骇鐢?`storageType=inline_summary` artifact銆?- [x] 濡傛湭鏉ラ渶瑕佽褰?LLM 鐢熸垚鏂囦欢锛岃姹傝蛋鏄惧紡 artifact 鐧昏璺緞锛岃€屼笉鏄鐢ㄦ櫘閫?response summary銆?
## 4. 绉婚櫎 Tool 鏅€氭憳瑕佺殑浼?artifact 鍐欏叆

- [x] 鍦?`recordToolCall(...)` 涓繚鐣?`tool_invocation_ledger` 鍐欏叆銆?- [x] 淇濈暀 Tool input summary銆乷utput summary銆乣llmObservation`銆乣structuredOutput`銆乴atency銆乻tatus銆乪rror銆乪xt 绛夊瓧娈点€?- [x] 绉婚櫎鎴栫鐢ㄨ嚜鍔ㄥ垱寤?`artifactType=tool_result` 鐨?artifact 閫昏緫銆?- [x] 纭鏅€?Tool `preferredObservationText` 涓嶄細鍐嶄骇鐢?`storageType=inline_summary` artifact銆?- [x] 纭 Tool 鍙繑鍥?observation 鑰屾病鏈夌湡瀹?artifact 鏃讹紝artifact 琛ㄤ笉鏂板璁板綍銆?
## 5. 淇濈暀 invocation ledger 涓殑鎽樿銆乷bservation 鍜?artifact refs

- [x] 淇濈暀 `ToolExecutionResult.artifactRefs`銆?- [x] 淇濈暀 Tool invocation 涓诲瓧娈典腑鐨勯涓?artifact ref 鎴栫幇鏈夊吋瀹瑰瓧娈点€?- [x] 淇濈暀 Tool invocation `ext` 涓殑瀹屾暣 artifact refs銆?- [x] 纭绉婚櫎浼?artifact 鍚庯紝ReAct 鍐崇瓥浠嶈兘浠?`llmObservation` / `structuredOutput` 鑾峰緱瓒冲淇℃伅銆?- [x] 纭宸ュ叿杩斿洖 observation 涓嶄細閫€鍖栦负鍙湁鈥滄垚鍔?澶辫触鈥濊繖绫荤┖娉涙枃鏈€?
## 6. 澧炲姞 artifact 鍑嗗叆淇濇姢

- [x] 澧炲姞闆嗕腑鍑嗗叆鍒ゆ柇锛屼綅缃彲閫夛細
  - [x] `LedgerRecordingService.recordArtifact(...)`
  - [x] 鐙珛 `ArtifactEligibilityPolicy`
  - [x] 鐙珛 `ArtifactLedgerGuard`
- [x] 鍑嗗叆瑙勫垯鑷冲皯鏍￠獙锛?  - [x] artifact 涓嶆槸鏅€?LLM/Tool 鎽樿銆?  - [x] artifact 涓嶆槸 `inline_summary` 浼骇鐗┿€?  - [x] artifact 鍏峰绋冲畾 `storageRef`銆乤rtifact ref銆佹枃浠惰矾寰勩€佸璞?key 鎴栫瓑浠峰紩鐢ㄣ€?  - [x] artifact 鍏峰鍙拷韪潵婧愶紝渚嬪 run/request/tool invocation/user upload/file write銆?- [x] 绂佹鏂板啓鍏ワ細
  - [x] `artifactType=llm_response`
  - [x] `artifactType=tool_result`
  - [x] `storageType=inline_summary`
- [x] 瀵硅鎷掔粷鐨?artifact 鍐欏叆鎻愪緵娓呮櫚鏃ュ織锛岄伩鍏嶉潤榛樹涪寮冮毦鎺掓煡銆?
## 7. 琛ュ厖鍗曞厓娴嬭瘯鍜屽洖褰掓祴璇?
- [x] 澧炲姞鎴栨洿鏂?`LedgerFactServiceTest`锛岃鐩栨櫘閫?LLM 璋冪敤涓嶆柊澧?artifact銆?- [x] 澧炲姞鎴栨洿鏂?`LedgerFactServiceTest`锛岃鐩栨櫘閫?Tool 璋冪敤涓嶆柊澧?artifact銆?- [x] 澧炲姞娴嬭瘯瑕嗙洊 Tool 甯?`artifactRefs` 鏃讹細
  - [x] refs 淇濈暀鍦?tool ledger銆?  - [x] 涓嶅洜 refs 鑷姩鍒涘缓浼?artifact銆?  - [x] 鐪熷疄 artifact 浠嶉渶鏄惧紡 artifact 鍐欏叆璺緞銆?- [x] 澧炲姞娴嬭瘯瑕嗙洊鍙鐢?artifact 鍙互鍐欏叆锛屼緥濡傛枃浠跺紩鐢ㄣ€佽剼鏈緭鍑恒€丳ython artifact 鎴?skill generated artifact銆?- [x] 澧炲姞娴嬭瘯瑕嗙洊 `inline_summary`銆乣llm_response`銆乣tool_result` 琚噯鍏ヤ繚鎶ゆ嫆缁濇垨鏍囪涓?legacy銆?- [x] 鏇存柊鍙楀奖鍝嶇殑宸叉湁娴嬭瘯锛屼笉鍐嶄緷璧栨櫘閫?Tool result 鑷姩鍙?artifact 鐨勬棫琛屼负銆?- [x] 鍥炲綊 Python tool 鍜?skill runtime 鐩稿叧娴嬭瘯锛岀‘璁?generated artifacts 璇箟娌℃湁琚鍒犮€?
## 8. 鏇存柊鏂囨。銆佹敞閲婂拰鍚庣画鍏煎璇存槑

- [x] 鍦?ledger/memory/artifact 浜ゆ帴鏂囨。涓ˉ鍏呮湰娆¤亴璐ｈ竟鐣屻€?- [x] 鍦ㄧ浉鍏虫祴璇曞懡鍚嶆垨娉ㄩ噴涓綋鐜?artifact ledger 鏄彲澶嶇敤浜х墿绱㈠紩銆?- [x] 璇存槑鍘嗗彶 `llm_response`銆乣tool_result`銆乣inline_summary` 涓?legacy pseudo artifact銆?- [x] 濡傛灉鍚庣画 memory/replay 鏌ヨ artifact锛岄粯璁よ繃婊?legacy pseudo artifact銆?- [x] 鍦ㄦ渶缁堣鏄庝腑鍒楀嚭锛?  - [x] 鍝簺浼?artifact 鍐欏叆琚Щ闄ゃ€?  - [x] 鍝簺 invocation ledger 瀛楁琚繚鐣欍€?  - [x] 鍝簺鐪熷疄 artifact 鍐欏叆璺緞浠嶇暀寰呭悗缁紑鍙戙€?
## 瀹屾垚鏍囧噯

- [x] 鏂版櫘閫?LLM 璋冪敤涓嶄細鏂板 artifact 琛屻€?- [x] 鏂版櫘閫?Tool 璋冪敤涓嶄細鏂板 artifact 琛屻€?- [x] `llm_invocation_ledger` 浠嶄繚瀛?LLM 璋冪敤鎽樿鍜屾ā鍨嬭皟鐢ㄤ簨瀹炪€?- [x] `tool_invocation_ledger` 浠嶄繚瀛?Tool observation銆乻tructured output 鍜?artifact refs銆?- [x] `artifact_ledger` 鏂拌褰曞彧浠ｈ〃鍙鐢ㄣ€佸彲瀵诲潃銆佸彲杩借釜鐨勪骇鐗┿€?- [x] legacy pseudo artifact 鏈夋槑纭繃婊ゆ垨鍏煎绛栫暐銆?- [x] 鐩稿叧鍗曞厓娴嬭瘯鍜屽洖褰掓祴璇曢€氳繃銆?
