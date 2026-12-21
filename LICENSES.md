# 使用コンポーネント

## アプリに含まれるもの

配布アプリの `Contents/Resources/Licenses/` に各ライセンス原文、Chromiumの第三者表示を同梱します。バンドル後の法的表示は `app.asar` 内にも残します。

| 対象 | 版・識別 | ライセンス / 原文 |
| --- | --- | --- |
| @modelcontextprotocol/server, core | 2.6.0 | Apache-2.0 / @modelcontextprotocol-server.txt, @modelcontextprotocol-core.txt |
| @opentelemetry/api | 1.9.1 | Apache-2.0 / @opentelemetry-api.txt |
| Electron | 45.7.0 | MIT、electron.txt、LICENSES.chromium.html |
| React、React DOM、Scheduler | 19.3.1、19.3.1、0.28.0 | MIT、react.txt、react-dom.txt、scheduler.txt |
| Three.js | 0.187.0 | MIT、three.txt |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | 1.1.1、静的な3Dモデルの簡略化 | MIT、meshoptimizer.txt |
| fflate | Three.js付属の圧縮ライブラリ | MIT、fflate.txt |
| Zod、Prism | 4.6.7、1.30.0 | MIT、zod.txt、prismjs.txt |
| Lucide React | 1.91.0 | ISCほか、Feather由来の表示を含むlucide-react.txt |
| csv-parse、csv-stringify | 7.0.3、6.9.0 | MIT、csv-parse.txt、csv-stringify.txt |
| jsdiff | 9.0.0 | BSD-3-Clause、diff.txt |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6) | 1.9.6、ローカルでビルドしたCLI | MIT、whisper.cpp.txt |
| [Whisper](https://github.com/openai/whisper) | [多言語baseの量子化版](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base-q5_1.bin) | MIT、whisper-model.txt |

ビルド時の固定版と依存関係は `package-lock.json` にあります。ASRは `scripts/setup-asr.mjs` が公式ソースとモデルのSHA-256を照合します。アプリアイコンは `scripts/app-icon.swift` から生成しています。

## 外部連携

FFmpeg、FFprobe、Blender、build123d環境、ChatGPT、Codex、VOICEVOX、Audio Studioおよびそのモデルはアプリに同梱していません。このMacで用意済みのコマンドまたは公式の接続経路を使います。FFmpegのコーデックはインストール済みビルドの構成に依存します。SkiaやChromium等の第三者表示は同梱の原文を参照してください。
