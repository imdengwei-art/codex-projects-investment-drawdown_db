"""Run with python3 -m unittest after checking out gh-pages under site/."""
from datetime import date, datetime, timedelta
import unittest
from unittest.mock import patch

import fetch


class ScheduleTest(unittest.TestCase):
    day = date(2026, 12, 30)
    previous = day - timedelta(days=1)
    closed = ("url", [(previous.isoformat(), 100)])
    opened = ("url", [(day.isoformat(), 101)])

    @patch("fetch.download")
    def test_weekend(self, download):
        self.assertFalse(fetch.trading_day(date(2027, 1, 2)))
        download.assert_not_called()

    @patch("fetch.download")
    def test_no_bar(self, download):
        download.return_value = self.closed
        self.assertFalse(fetch.trading_day(self.day))
        self.assertEqual(download.call_count, 2)

    @patch("fetch.download")
    def test_second_provider_confirms(self, download):
        download.side_effect = [self.closed, self.opened]
        self.assertTrue(fetch.trading_day(self.day))

    @patch("fetch.time.sleep")
    @patch("fetch.download")
    def test_outage(self, download, sleep):
        download.side_effect = TimeoutError()
        with self.assertRaises(SystemExit):
            fetch.trading_day(self.day)
        self.assertEqual(download.call_count, 6)

    def test_delayed_new_year_run(self):
        target, overseas = fetch.market_dates(datetime(2027, 1, 1, 3, 30))
        self.assertEqual(target, date(2026, 12, 31))
        self.assertEqual(overseas, date(2026, 12, 30))
        self.assertEqual(fetch.market_dates(datetime(2026, 12, 31, 20)), (target, overseas))
        self.assertEqual(fetch.market_dates(datetime(2027, 1, 2, 3, 26))[0], date(2027, 1, 1))

    def test_friday_after_midnight(self):
        self.assertEqual(fetch.market_dates(datetime(2027, 1, 9, 1))[0], date(2027, 1, 8))
        self.assertEqual(fetch.market_dates(datetime(2027, 1, 9, 20))[0], date(2027, 1, 9))

    @patch.dict("os.environ", {"MARKET_AS_OF": "2027-01-01T03:30:11+08:00"})
    def test_frozen_run_time(self):
        self.assertEqual(fetch.market_dates(fetch.run_time())[0], date(2026, 12, 31))

    def test_close_dates(self):
        with patch.object(fetch, "end", self.day), patch.object(fetch, "overseas_end", self.previous):
            for key in ("shanghai", "csi300", "hsi", "nikkei", "silver-td", "gold-main"):
                self.assertEqual(fetch.cutoff(key, fetch.assets[key]["source"]["provider"]), self.day)
            for key in ("sp500", "gold", "silver", "ftse", "wti", "usdjpy"):
                self.assertEqual(fetch.cutoff(key, fetch.assets[key]["source"]["provider"]), self.previous)
