"""只合成晓晓神经网络语音；输入为 UTF-8 JSON，标准输出为 MP3。"""
import asyncio
import json
import sys

import edge_tts


async def main():
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    text = request["text"]
    if not isinstance(text, str) or not 1 <= len(text) <= 220:
        raise ValueError("invalid text")
    speaker = edge_tts.Communicate(text, voice="zh-CN-XiaoxiaoNeural")
    async for chunk in speaker.stream():
        if chunk["type"] == "audio":
            sys.stdout.buffer.write(chunk["data"])
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    asyncio.run(main())
