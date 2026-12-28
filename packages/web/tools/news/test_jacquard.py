"""The skirt uses one continuous, non-mirrored design with scale-dependent detail."""

import cv2 as cv
import numpy as np
import pytest

from jacquard import FRAME_COUNT, HEIGHT, RADIUS, TARGET, WIDTH, register, samples, weave


def test_reject_unrelated_source(tmp_path):
    wrong = tmp_path / "announcer-tpose-360-ref-outfit-final.mp4"
    wrong.write_bytes(b"not the turntable")
    with pytest.raises(ValueError, match="Expected announcer"):
        samples(wrong)


def test_registration_keeps_shifted_yarn_in_focus_across_the_end_of_the_turn():
    rng = np.random.default_rng(7)
    signal = cv.GaussianBlur(rng.uniform(0, 255, (84, 128)).astype(np.uint8), (5, 5), 1)
    frames = {j % FRAME_COUNT: np.roll(signal, j, axis=1) for j in range(-RADIUS, RADIUS + 1)}
    registered = register(frames, 0)
    core = np.s_[16:-16, 16:-16]
    error = np.abs(registered[core] - signal[core].astype(float)).mean()
    unaligned = np.abs(np.mean(list(frames.values()), axis=0)[core] - signal[core]).mean()
    assert error < 0.12 * unaligned


def test_loom_is_repeatable_and_retains_the_underlying_pattern():
    image = np.zeros((96, 160), np.float32)
    image[:, :80] = -0.8
    image[:, 80:] = 0.8
    cloth = weave(image)
    np.testing.assert_array_equal(cloth, weave(image))
    assert cloth[:, 90:].mean() > cloth[:, :70].mean() + 16
    assert cloth[:, :70].std() > 3


def test_lifted_threads_change_direction_with_the_pattern():
    dark, light = [weave(np.full((128, 128), tone, dtype=np.float32)).astype(float) for tone in (-0.85, 0.85)]
    assert np.diff(dark, axis=1).std() < 0.9 * np.diff(dark, axis=0).std()
    assert np.diff(light, axis=0).std() < 0.9 * np.diff(light, axis=1).std()


def test_uniform_cloth_has_no_dominant_grid_frequency():
    for tone in (-0.85, 0.85):
        cloth = weave(np.full((128, 128), tone, dtype=np.float32)).astype(float)
        amplitude = np.abs(np.fft.rfft2(cloth - cloth.mean()))
        assert amplitude.max() < 10 * np.sqrt(np.mean(amplitude**2))


def test_delivered_texture_holds_the_dye_when_minified_and_has_a_distinct_back():
    image = cv.imread(str(TARGET), cv.IMREAD_GRAYSCALE)
    assert image.shape == (HEIGHT, WIDTH)
    linear = ((image.astype(np.float32) / 255 + 0.055) / 1.055) ** 2.4
    assert linear.mean() == pytest.approx(0.22, abs=0.005)
    # Check the motif independently of the individual thread crossings.
    motif = cv.GaussianBlur(linear, (9, 9), 1.8)
    assert np.std(linear - motif) > 0.015
    assert np.mean(abs(motif - motif[:, ::-1])) > 0.03
    assert np.mean(abs(motif - np.roll(motif, WIDTH // 2, axis=1))) > 0.03
    assert np.mean(abs(motif[:, 0] - motif[:, -1])) < 0.024
