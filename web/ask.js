// A small vision-language model in the browser. It answers questions about the picture and reads
// the car numbers, which tell the two cars of a team apart. The same questions as in vision/ask.py.
const LIBRARY = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
const MODEL = "onnx-community/Qwen3.5-0.8B-ONNX-OPT",
  VERSION = "9a4c21d8f724176b0a7edaaed36303044451886e";
let ready, lib, processor, model;

async function start() {
  if (!(await navigator.gpu?.requestAdapter()))
    throw new Error("this needs a browser that can use the graphics card, such as a current Chrome, Edge or Safari");
  lib = await import(LIBRARY);
  const sizes = {};
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.total) return;
    sizes[p.file] = [p.loaded, p.total];
    const [done, total] = Object.values(sizes).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]);
    postMessage({ kind: "loading", done, total });
  };
  processor = await lib.AutoProcessor.from_pretrained(MODEL, { revision: VERSION });
  model = await lib.Qwen3_5ForConditionalGeneration.from_pretrained(MODEL, {
    revision: VERSION,
    device: "webgpu",
    progress_callback,
    dtype: { embed_tokens: "q4", vision_encoder: "q4", decoder_model_merged: "q4" },
  });
}

async function answer(picture, question, longest, onText) {
  const scale = Math.min(1, 640 / Math.max(picture.width, picture.height)),
    canvas = new OffscreenCanvas(Math.round(picture.width * scale), Math.round(picture.height * scale));
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  const image = await lib.RawImage.fromBlob(await canvas.convertToBlob());
  const text = processor.apply_chat_template(
    [{ role: "user", content: [{ type: "image" }, { type: "text", text: question }] }],
    { add_generation_prompt: true, enable_thinking: false },
  );
  const inputs = await processor(text, image.rgb());
  const streamer =
    onText &&
    new lib.TextStreamer(processor.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: onText,
    });
  const out = await model.generate({ ...inputs, max_new_tokens: longest, do_sample: false, streamer });
  return processor
    .batch_decode(out.slice(null, [inputs.input_ids.dims.at(-1), null]), { skip_special_tokens: true })[0]
    .trim();
}

onmessage = async ({ data: { id, kind, image, question } }) => {
  try {
    await (ready ||= start());
    const text =
      kind === "number"
        ? await answer(image, question, 8)
        : await answer(image, question, 120, (part) => postMessage({ kind: "part", id, part }));
    postMessage({ kind: "answer", id, text });
  } catch (error) {
    if (!model) ready = null;
    postMessage({ kind: "failed", id, text: String(error.message || error) });
  } finally {
    image.close();
  }
};
