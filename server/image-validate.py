"""Validate and normalize private chat images. Invoked with Hermes's existing Pillow runtime."""
import json
import os
import resource
import sys
import warnings
from PIL import Image, ImageOps

os.umask(0o077)
resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
Image.MAX_IMAGE_PIXELS = 25_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
try:
    source, target = sys.argv[1:3]
    with Image.open(source) as image:
        fmt = image.format
        if fmt not in ('PNG', 'JPEG', 'WEBP'):
            raise ValueError('Use a PNG, JPEG, or WebP image.')
        if getattr(image, 'is_animated', False):
            raise ValueError('Animated images are not supported. Paste a still image.')
        if max(image.size) > 12000 or image.width * image.height > 25_000_000:
            raise ValueError('Image dimensions are too large. Resize it and try again.')
        image.load()
        clean = ImageOps.exif_transpose(image).convert('RGBA' if 'A' in image.getbands() or 'transparency' in image.info else 'RGB')
        # A fresh pixel image strips EXIF/location, comments, and embedded metadata.
        fresh = Image.new(clean.mode, clean.size)
        fresh.paste(clean)
        options = {'quality': 95} if fmt in ('JPEG', 'WEBP') else {'compress_level': 6}
        fresh.save(target, format=fmt, **options)
        if os.path.getsize(target) > 8 * 1024 * 1024:
            raise ValueError('Image is too large after processing. Resize it and try again.')
        print(json.dumps({'mime': {'PNG': 'image/png', 'JPEG': 'image/jpeg', 'WEBP': 'image/webp'}[fmt], 'width': fresh.width, 'height': fresh.height}))
except Exception as error:
    message = str(error) if isinstance(error, ValueError) else 'This image could not be decoded. Use a valid PNG, JPEG, or WebP.'
    print(json.dumps({'error': message[:180]}))
    sys.exit(1)
