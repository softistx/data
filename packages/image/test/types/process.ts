// What `process` and `defineImageSet` refuse. Checked by `tsc --noEmit`, never run.
import type { ImageInput, ImageSet, ImageSetOptions } from '../../src';
import { ImageError, renderImage, stripImage } from '../../src';
import { defineImageSet } from '../../src/set/define-image-set';

const set = defineImageSet({ sizes: [64] });

// An input is bytes, a buffer, a Blob or a stream: not a path.
// @ts-expect-error a string is not an image input
set.process('a path');

// @ts-expect-error a crop needs x, y and size
set.process(new Uint8Array(), { crop: { x: 0, y: 0 } });

// @ts-expect-error a crop is { x, y, size }, not a width and a height
set.process(new Uint8Array(), { crop: { x: 0, y: 0, width: 1, height: 1 } });

// @ts-expect-error sizes is a list of sides, not one number
defineImageSet({ sizes: 64 });

// @ts-expect-error a size is a number
defineImageSet({ sizes: ['64'] });

// @ts-expect-error an option the set does not have
defineImageSet({ width: 64 });

// @ts-expect-error `process` takes no option but `crop`
set.process(new Uint8Array(), { quality: 10 });

// @ts-expect-error the format is webp or png
defineImageSet({ format: 'avif' });

// @ts-expect-error lossless is WebP's: a PNG is always lossless
defineImageSet({ format: 'png', lossless: true });

// @ts-expect-error quality is WebP's
defineImageSet({ format: 'png', quality: 90 });

// @ts-expect-error lossless is a boolean
defineImageSet({ lossless: 'yes' });

// The content type follows the format, in the set's type.
const png = defineImageSet({ format: 'png' });
const t: 'image/png' = png.contentType;
const w: 'image/webp' = defineImageSet().contentType;
const lossy: 'image/webp' = defineImageSet({ lossless: true }).contentType;
// @ts-expect-error a png set's content type is not webp
const notWebp: 'image/webp' = png.contentType;
// @ts-expect-error a png set names its format
defineImageSet<'png'>();
// Options typed only as `ImageSetOptions` give a set of either format.
const loose: ImageSetOptions = { format: 'png' };
const either: ImageSet = defineImageSet(loose);
void either;
// A set of either format is an `ImageSet`.
const any: ImageSet[] = [png, defineImageSet()];
async function variantTypes() {
	const [variant] = (await png.process(new Uint8Array())).variants;
	const v: 'image/png' | undefined = variant?.contentType;
	void v;
}
void [t, w, lossy, notWebp, any, variantTypes];

// What is accepted, so a refusal above is the cause and not a broken import.
set.process(new Uint8Array(), { crop: { x: 0, y: 0, size: 1 } });
set.process(new Blob([]));
defineImageSet({ format: 'png', sizes: [64] });
defineImageSet({ format: 'webp', lossless: true, quality: 100 });
defineImageSet({ lossless: false });

// The input type is exported, and a Uint8Array and a Blob are inputs.
const inputs: ImageInput[] = [new Uint8Array(), new Blob([])];
// @ts-expect-error a number is not an image input
const notAnInput: ImageInput = 1;

// The error codes and reasons are closed lists.
new ImageError('INVALID_CROP', 'crop');
// @ts-expect-error a code the package does not have
new ImageError('BAD_CROP', 'crop');
// @ts-expect-error a reason the package does not have
new ImageError('INVALID_CROP', 'shape');
void inputs;
void notAnInput;

// renderImage: a size is exact (width and height) or inside (maxSide, or a box).
renderImage(new Uint8Array(), { maxSide: 1024, format: 'same' });
renderImage(new Uint8Array(), { fit: 'inside', width: 800, format: 'jpeg' });
renderImage(new Uint8Array(), { width: 8, height: 8, format: 'png' });

// @ts-expect-error a maxSide cannot sit beside a width
renderImage(new Uint8Array(), { maxSide: 8, width: 8, format: 'png' });

// @ts-expect-error the exact size needs both sides
renderImage(new Uint8Array(), { width: 8, format: 'png' });

// @ts-expect-error a size is required: use maxSide or fit: 'inside'
renderImage(new Uint8Array(), { format: 'png' });

// stripImage keeps the size: no maxSide, no width, no height, no crop.
stripImage(new Uint8Array(), { format: 'jpeg', quality: 70 });

// @ts-expect-error stripImage has no maxSide: use renderImage to cap
stripImage(new Uint8Array(), { maxSide: 1024 });

// @ts-expect-error stripImage has no crop
stripImage(new Uint8Array(), { crop: { x: 0, y: 0, width: 1, height: 1 } });
