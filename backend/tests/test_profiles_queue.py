"""Person profiles, per-person history, and the video job queue/cancel."""

import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from cubecam import history
from cubecam.api.main import app
from cubecam.vision import jobs

ANALYSIS = {"summary": {"time": 12.5, "moves": 2, "tps": 1.0, "rotations": 0, "score": 5.0, "timed": True},
            "pauses": [], "phases": []}


def test_profiles_and_history_are_separate_per_person(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "DB", str(tmp_path / "history.db"))
    monkeypatch.setenv("CUBECAM_HISTORY_REMOTE", "off")

    people = history.list_persons()
    assert len(people) == 1 and people[0]["name"] == history.DEFAULT_PERSON_NAME
    default_id = people[0]["id"]

    xiaoming = history.create_person(" 小明 ")
    assert xiaoming["name"] == "小明"
    with pytest.raises(ValueError):
        history.create_person("小明")
    with pytest.raises(ValueError):
        history.create_person("   ")

    a = history.save("R U", "U' R'", None, "typed", ANALYSIS)
    b = history.save("R U", "U' R'", None, "typed", ANALYSIS, person_id=xiaoming["id"])
    assert a["id"] != b["id"]  # the same solve by two people is two records
    assert a["person_id"] == default_id and b["person_id"] == xiaoming["id"]
    assert [x["id"] for x in history.list_all(default_id)] == [a["id"]]
    assert [x["id"] for x in history.list_all(xiaoming["id"])] == [b["id"]]
    assert len(history.list_all()) == 2
    with pytest.raises(ValueError):
        history.save("R U", "U' R'", None, "typed", ANALYSIS, person_id=99999)


def test_profiles_and_history_api(tmp_path, monkeypatch):
    monkeypatch.setattr(history, "DB", str(tmp_path / "history.db"))
    monkeypatch.setenv("CUBECAM_HISTORY_REMOTE", "off")
    client = TestClient(app)

    people = client.get("/api/profiles").json()["profiles"]
    assert len(people) == 1
    made = client.post("/api/profiles", json={"name": "小红"})
    assert made.status_code == 200 and made.json()["name"] == "小红"
    pid = made.json()["id"]
    assert client.post("/api/profiles", json={"name": "小红"}).status_code == 422
    assert client.post("/api/profiles", json={"name": "  "}).status_code == 422

    saved = client.post("/api/history", json={"scramble": "R U", "solution": "U' R'", "total_time": None,
                                              "source": "typed", "person_id": pid})
    assert saved.status_code == 200 and saved.json()["person_id"] == pid
    assert client.get(f"/api/history?person_id={pid}").json()["solves"][0]["id"] == saved.json()["id"]
    assert client.get(f"/api/history?person_id={people[0]['id']}").json()["solves"] == []
    assert client.post("/api/history", json={"scramble": "R U", "solution": "U' R'", "person_id": 99999}).status_code == 422


@pytest.fixture
def fresh_queue(monkeypatch):
    jobs.JOBS.clear()
    jobs._QUEUE.clear()
    jobs._WORKER_RUNNING = False
    yield
    for job in list(jobs.JOBS.values()):
        job.cancel_event.set()
    for up in list(jobs.UPLOADS_DONE.values()):
        up.finished.set()
    deadline = time.time() + 2
    while jobs._WORKER_RUNNING and time.time() < deadline:
        time.sleep(0.02)
    jobs.JOBS.clear()
    jobs._QUEUE.clear()
    jobs._WORKER_RUNNING = False


def _wait(predicate, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return False


def test_jobs_run_one_at_a_time_and_queued_cancel(tmp_path, monkeypatch, fresh_queue):
    started, gates = [], {}
    lock = threading.Lock()

    def fake(job, path):
        job.status = "reading"
        gate = threading.Event()
        gates[job.id] = gate
        with lock:
            started.append(job.id)
        while not gate.is_set():
            jobs._check_cancel(job)
            time.sleep(0.01)
        return {"solved": False, "moves": [], "mode": "guessed", "history_id": None}

    monkeypatch.setattr(jobs, "guessed_result", fake)
    files = []
    for name in ("a.mp4", "b.mp4", "c.mp4"):
        p = tmp_path / name
        p.write_bytes(b"x")
        files.append(str(p))
    j1 = jobs.start(files[0], "R U", person_id=1, person_name="默认人物", name="第一局")
    j2 = jobs.start(files[1], "R U", person_id=2, person_name="小明", name="第二局")
    j3 = jobs.start(files[2], "R U", person_id=1, person_name="默认人物", name="第三局")

    assert _wait(lambda: started == [j1.id])
    assert j1.status == "reading" and j2.status == "queued" and j3.status == "queued"
    listing = {x["id"]: x for x in jobs.list_jobs()}
    assert listing[j1.id]["status"] == "reading"
    assert listing[j2.id]["queue_position"] == 1 and listing[j3.id]["queue_position"] == 2
    assert listing[j2.id]["person_name"] == "小明"

    # cancel the queued second job: it never runs, the third moves up behind the first
    jobs.cancel(j2.id)
    assert j2.status == "canceled"
    gates[j1.id].set()
    assert _wait(lambda: started == [j1.id, j3.id])
    assert _wait(lambda: j1.status == "done")
    gates[j3.id].set()
    assert _wait(lambda: j3.status == "done")
    assert started == [j1.id, j3.id]


def test_running_job_can_be_canceled(tmp_path, monkeypatch, fresh_queue):
    started = threading.Event()
    gate = threading.Event()

    def fake(job, path):
        job.status = "reading"
        started.set()
        while not gate.is_set():
            jobs._check_cancel(job)
            time.sleep(0.01)
        return {"solved": False, "moves": [], "mode": "guessed"}

    monkeypatch.setattr(jobs, "guessed_result", fake)
    p = tmp_path / "slow.mp4"
    p.write_bytes(b"x")
    job = jobs.start(str(p), "R U", person_id=1, person_name="默认人物", name="慢慢算")
    assert started.wait(2)
    jobs.cancel(job.id)
    assert job.status == "canceled"
    assert _wait(lambda: job.status == "canceled" and not jobs._WORKER_RUNNING)
