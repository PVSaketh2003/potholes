"""The shapes below are taken from real false detections: mirrors, handlebars and concrete blocks on a motorcycle clip."""
from surveys import sanity

WIDE = 16 / 9


def track(path, cover=0., conf=.8, step=1 / 25):
    return {"conf": conf, "boxes": [(i * step, *b) for i, b in enumerate(path)], "cover": [cover] * len(path)}


def approaching(n=40):
    return [(.4 - i * .003, .4 + i * .008, .5 + i * .003, .43 + i * .01) for i in range(n)]


def still(box, n=60):
    return [box] * n


def test_a_pothole_the_camera_drives_over_is_kept():
    assert sanity.reject({1: track(approaching())}, True, WIDE) == set()


def test_parts_of_a_vehicle_go():
    mirror = still((.75, .68, .92, .81))
    assert sanity.reject({1: track(mirror, cover=.97)}, False, WIDE) == {1}
    assert sanity.reject({1: track(mirror)}, True, WIDE) == {1}, "it stays put while the road moves"


def test_a_parked_camera_may_stare_at_a_pothole():
    assert sanity.reject({1: track(still((.3, .7, .7, .9)))}, False, WIDE) == set()


def test_blocks_standing_up_in_the_distance_go():
    assert sanity.reject({1: track(still((.64, .47, .74, .62)))}, False, WIDE) == {1}


def test_faint_guesses_go():
    assert sanity.reject({1: track(approaching(), conf=.4)}, True, WIDE) == {1}


def test_a_pothole_beside_a_car_is_kept():
    pothole, car = (.2, .6, .5, .7), (.45, .3, .8, .66)
    assert sanity.covered(pothole, [car]) < .5
    assert sanity.reject({1: track(still(pothole), cover=sanity.covered(pothole, [car]))}, False, WIDE) == set()


def test_short_glimpses_of_a_known_mirror_go_too():
    tracks = {i: track(still((.75, .68 + i / 200, .92, .81 + i / 200)), cover=.9) for i in range(3)}
    tracks[9] = track(still((.75, .69, .92, .82), 4))
    assert sanity.reject(tracks, False, WIDE) == {0, 1, 2, 9}


def test_the_top_of_the_picture_is_not_road():
    assert sanity.reject({1: track(still((.0, .0, .2, .1)))}, False, WIDE) == {1}


def test_where_mirrors_keep_appearing_is_not_road_but_elsewhere_is():
    tracks = {i: track(still((.75, .68, .92, .81)), cover=.9) for i in range(6)}
    tracks[8], tracks[9] = track(still((.78, .62, .96, .78))), track(still((.3, .6, .5, .7)))
    assert sanity.reject(tracks, False, WIDE) == {*range(6), 8}
