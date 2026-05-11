# Irodori Long TTS Frontend

Irodori-TTSで長文を分割しながら順番に変換するための静的フロントエンドです。

## 使い方

GradioのCORSを避けるため、同梱のローカルプロキシから開きます。

```powershell
.\start-server.cmd
```

その後、ブラウザで `http://localhost:8787` を開きます。Irodori-TTSのGradioは `http://localhost:7860` で起動している想定です。

既定では `POST http://localhost:8787/gradio_api/call/_run_generation` にGradio形式のJSONを送ります。`server.js` が `http://localhost:7860` へプロキシします。

送信フィールド:

- `checkpoint`: HF repo id またはローカルcheckpoint
- `text`: 変換するチャンク本文
- `uploaded_audio`: 参照音声ファイルが選ばれている場合のみ
- `num_steps`: サンプリングステップ数

Gradioのイベント結果から最初の音声ファイルを取得して再生します。

## Irodori-TTS側の目安

Irodori-TTS v2はCLIとGradio UIが提供されています。README上では、Baseモデルは `Aratako/Irodori-TTS-500M-v2`、VoiceDesignは `Aratako/Irodori-TTS-500M-v2-VoiceDesign` を使い分ける形です。

このフロントエンドから直接CLIは実行できないため、FastAPIなどで `infer.py` を呼ぶ薄いAPIを用意すると接続できます。
