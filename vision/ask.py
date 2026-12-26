"""Asks a small vision-language model about a picture. Runs on your own computer, no key needed.

    python -m vision.ask photo.jpg "Is the track wet?"

The model (Qwen3.5, 0.8 billion weights) sees well, but it was made before the cars of 2026 and
mixes up teams. So the cars found by the camera's own networks are written into the question.
"""

import sys

from PIL import Image, ImageOps

MODEL = "Qwen/Qwen3.5-0.8B"


class Commentator:
    def __init__(self, model: str = MODEL):
        import torch
        from transformers import AutoModelForImageTextToText, AutoProcessor

        self.device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
        self.processor = AutoProcessor.from_pretrained(model)
        self.model = AutoModelForImageTextToText.from_pretrained(model, dtype="auto").to(self.device).eval()

    def __call__(self, picture: Image.Image, question: str, cars: list = (), longest: int = 120) -> str:
        """cars: names from left to right, for example ["McLaren of Norris", "Ferrari of Leclerc"]."""
        picture = ImageOps.exif_transpose(picture).convert("RGB")
        picture.thumbnail((768, 768))
        messages = [
            {
                "role": "user",
                "content": [{"type": "image", "image": picture}, {"type": "text", "text": prompt(question, cars)}],
            }
        ]
        inputs = self.processor.apply_chat_template(
            messages,
            add_generation_prompt=True,
            tokenize=True,
            return_dict=True,
            return_tensors="pt",
            enable_thinking=False,
        ).to(self.device)
        answer = self.model.generate(**inputs, max_new_tokens=longest, do_sample=False)
        return self.processor.decode(answer[0, inputs["input_ids"].shape[1] :], skip_special_tokens=True).strip()


def prompt(question: str, cars=()) -> str:
    known = (
        f"Formula 1 cars in this picture, from left to right: {', '.join(cars)}. These names are right.\n"
        if cars
        else ""
    )
    return f"{known}{question}\nAnswer in one or two short sentences. Say so if the picture does not show it."


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(Commentator()(Image.open(sys.argv[1]), sys.argv[2]))
