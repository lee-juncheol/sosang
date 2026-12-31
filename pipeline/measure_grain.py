"""Print the grain table of crates/photo-courier/src/film.rs and src/filmEffects.ts.

Flat greys go through spektrafilm with and without grain (no blur, 5.83 um pixels); the
covariance of the difference gives, per tone, how the three layers move red, green and blue.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent.parent / 'vendor/spektrafilm/src'))
from spektrafilm.runtime.params_builder import digest_params, init_params  # noqa: E402
from spektrafilm.runtime.pipeline import SimulationPipeline  # noqa: E402

FILM, PAPER = 'kodak_portra_400', 'kodak_portra_endura'
WIDTH, PATCH, PER_ROW, ROWS = 6000, 192, 31, 4


def develop(image, grain):
    p = init_params(FILM, PAPER)
    p.camera.auto_exposure = False
    p.io.input_cctf_decoding = False
    p.io.input_color_space = 'sRGB'
    p = digest_params(p)
    p.film_render.halation.active = False
    p.film_render.dir_couplers.diffusion_size_um = 0
    p.film_render.grain.active = grain
    p.film_render.grain.blur = 0.0
    p.print_render.glare.active = False
    p.camera.lens_blur_um = p.enlarger.lens_blur = p.scanner.lens_blur = 0
    p.scanner.unsharp_mask = (0, 0)
    p.scanner.white_correction = p.scanner.black_correction = False
    return SimulationPipeline(p).process(image)


def main():
    stops = np.linspace(-6.5, 5.5, PER_ROW * ROWS)
    patches = [(slice(i // PER_ROW * PATCH, (i // PER_ROW + 1) * PATCH), slice(i % PER_ROW * PATCH, (i % PER_ROW + 1) * PATCH)) for i in range(len(stops))]
    image = np.zeros((PATCH * ROWS, WIDTH, 3))
    for at, stop in zip(patches, stops):
        image[at] = 0.184 * 2 ** stop
    flat, grainy = develop(image.copy(), False), develop(image.copy(), True)
    levels = np.array([flat[at].reshape(-1, 3).mean(0) for at in patches])
    layers = np.array([np.linalg.cholesky(np.cov((grainy[at] - flat[at]).reshape(-1, 3).T) + 1e-14 * np.eye(3)) for at in patches])
    black, span = levels[0], levels[-1] - levels[0]
    table = np.stack([np.interp(np.linspace(0, 1, 17), (levels[:, k] - black[k]) / span[k], layers[:, k, l] / span[k] * 35000 / WIDTH)
                      for k in range(3) for l in range(k + 1)], axis=1)
    table[[0, -1]] = 0
    for row in table:
        print('[' + ', '.join(f'{v:.3f}' for v in row) + '],')


if __name__ == '__main__':
    main()
