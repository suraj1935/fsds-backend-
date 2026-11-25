#!/usr/bin/env python3
"""Step 8f: Machine Learning Model Comparison for Talent Matching.

Trains and evaluates baseline, linear, tree, and ranking models
under grouped candidate cross-validation and leave-one-job-out.
Supports isolation, neutral fills, and reproducibility.
"""

import argparse
from datetime import datetime, timezone
import json
import os
import sys

# Ensure repository root is on sys.path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lightgbm import LGBMClassifier, LGBMRegressor
from matplotlib import pyplot as plt
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LogisticRegression, RidgeCV
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from ml.features import (
    BASE_NUMERIC_COLS,
    EXPERIENCE_NUMERIC_COLS,
    FILL_RULES,
    prepare_features,
)
from ml.metrics import (
    compute_bootstrap_ci_and_delta,
    evaluate_all_jobs,
)


def log_test_run(
    log_path="data/labels/test-runs.log", system_name="model-comparison"
):
    """Appends an entry to test-runs.log when evaluating test set."""
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    entry = f"{datetime.now(timezone.utc).isoformat()} | system: {system_name} | set: test | run recorded\n"
    with open(log_path, "a", encoding="utf-8") as f:
        f.write(entry)


def print_rehearsal_banner(is_rehearsal):
    if is_rehearsal:
        print(
            "================================================================================"
        )
        print("  REHEARSAL DATA, results do not measure real ranking quality.")
        print(
            "================================================================================\n"
        )


def run_model_comparison(data_path, out_dir, seed=42, is_final=False, confirm_test=False, publish_model=False):
    is_rehearsal = "rehearsal" in data_path.lower() or "synthetic" in data_path.lower()
    print_rehearsal_banner(is_rehearsal)

    if not os.path.exists(data_path):
        raise FileNotFoundError(f"Dataset file not found: {data_path}")

    os.makedirs(out_dir, exist_ok=True)
    models_dir = os.path.join(os.path.dirname(__file__), "models")
    os.makedirs(models_dir, exist_ok=True)

    df = pd.read_csv(data_path)
    print(f"Loaded dataset: {data_path} ({len(df)} rows, {len(df.columns)} columns)")

    # Target sets
    dev_mask = df["split"] == "dev"
    test_mask = df["split"] == "test"
    dev_df = df[dev_mask].copy()
    test_df = df[test_mask].copy()

    print(f"Dev set: {len(dev_df)} pairs across {dev_df['candidate_id'].nunique()} candidates, {dev_df['job_id'].nunique()} jobs.")
    print(f"Test set: {len(test_df)} pairs across {test_df['candidate_id'].nunique()} candidates, {test_df['job_id'].nunique()} jobs.")

    if is_final:
        if not confirm_test:
            print("Error: --final requires --confirm-test to evaluate on the blind test set.")
            sys.exit(1)
        log_test_run(system_name=f"python-ml-final ({os.path.basename(out_dir)})")
        print("Logged test evaluation to data/labels/test-runs.log.")

    # Two feature configurations: with experience and without experience
    feature_configs = [
        {"name": "with_exp", "with_experience": True},
        {"name": "no_exp", "with_experience": False},
    ]

    all_results = []
    skip_messages = []

    # Check LightGBM thresholds
    n_dev_rows = len(dev_df)
    n_dev_jobs = dev_df["job_id"].nunique()

    skip_lgbm_reg = n_dev_rows < 300
    if skip_lgbm_reg:
        msg = f"LightGBM Regressor: Skipped because dev set has {n_dev_rows} rows (minimum required: 300 rows to prevent small-N overfitting)."
        skip_messages.append(msg)
        print(f"\n[SKIP RULE] {msg}")

    skip_lgbm_ranker = n_dev_jobs < 15
    if skip_lgbm_ranker:
        msg = f"LightGBM Ranker: Skipped because dataset has {n_dev_jobs} jobs (minimum required: 15 query groups for learning-to-rank)."
        skip_messages.append(msg)
        print(f"[SKIP RULE] {msg}\n")

    # Fixed baselines (independent of experience features)
    baseline_systems = ["random", "skill_only_score", "baseline_score", "mean_predictor"]

    # 1. Evaluate non-trained baselines on dev set
    rng = np.random.RandomState(seed)
    dev_df["score_random"] = rng.uniform(0.0, 100.0, size=len(dev_df))
    dev_df["score_skill_only"] = dev_df["skill_only_score"]
    dev_df["score_baseline"] = dev_df["baseline_score"]
    dev_df["score_mean_predictor"] = float(dev_df["fit"].mean())

    baseline_cols = {
        "random": "score_random",
        "skill_only_score": "score_skill_only",
        "baseline_score": "score_baseline",
        "mean_predictor": "score_mean_predictor",
    }

    for bsys in baseline_systems:
        col = baseline_cols[bsys]
        overall, _ = evaluate_all_jobs(dev_df, score_col=col, fit_col="fit")
        ci_res = compute_bootstrap_ci_and_delta(dev_df, col, baseline_score_col="score_baseline", rounds=1000, seed=seed)

        mae = mean_absolute_error(dev_df["fit"], dev_df[col]) if bsys in ["mean_predictor"] else None
        rmse = np.sqrt(mean_squared_error(dev_df["fit"], dev_df[col])) if bsys in ["mean_predictor"] else None
        r2 = r2_score(dev_df["fit"], dev_df[col]) if bsys in ["mean_predictor"] else None

        all_results.append({
            "system": bsys,
            "feature_set": "n/a",
            "eval_scheme": "grouped_5fold",
            "ndcg3": overall["ndcg3"],
            "ndcg5": overall["ndcg5"],
            "ndcg5_ci_low": ci_res["model_ci"][0],
            "ndcg5_ci_high": ci_res["model_ci"][1],
            "p3": overall["p3"],
            "p5": overall["p5"],
            "r5": overall["r5"],
            "spearman": overall["spearman"],
            "mae": mae,
            "rmse": rmse,
            "r2": r2,
            "paired_delta_low": ci_res["paired_ci"][0],
            "paired_delta_high": ci_res["paired_ci"][1],
            "clears_baseline": ci_res["clears_baseline"],
        })

        # Save prediction file
        preds_df = dev_df[["candidate_id", "job_id", col]].rename(columns={col: "score"})
        preds_df.to_csv(os.path.join(out_dir, f"preds_{bsys}.csv"), index=False)

    # 1b. Evaluate non-trained baselines under LOJO
    jobs = sorted(dev_df["job_id"].unique())
    dev_df["score_mean_predictor_lojo"] = np.zeros(len(dev_df))
    for jid in jobs:
        train_idx = dev_df["job_id"] != jid
        val_idx = dev_df["job_id"] == jid
        dev_df.loc[val_idx, "score_mean_predictor_lojo"] = float(dev_df.loc[train_idx, "fit"].mean())

    baseline_lojo_cols = {
        "random": "score_random",
        "skill_only_score": "score_skill_only",
        "baseline_score": "score_baseline",
        "mean_predictor": "score_mean_predictor_lojo",
    }

    for bsys in baseline_systems:
        col = baseline_lojo_cols[bsys]
        overall, _ = evaluate_all_jobs(dev_df, score_col=col, fit_col="fit")
        ci_res = compute_bootstrap_ci_and_delta(dev_df, col, baseline_score_col="score_baseline", rounds=1000, seed=seed)

        mae = mean_absolute_error(dev_df["fit"], dev_df[col]) if bsys in ["mean_predictor"] else None
        rmse = np.sqrt(mean_squared_error(dev_df["fit"], dev_df[col])) if bsys in ["mean_predictor"] else None
        r2 = r2_score(dev_df["fit"], dev_df[col]) if bsys in ["mean_predictor"] else None

        all_results.append({
            "system": bsys,
            "feature_set": "n/a",
            "eval_scheme": "leave_one_job_out",
            "ndcg3": overall["ndcg3"],
            "ndcg5": overall["ndcg5"],
            "ndcg5_ci_low": ci_res["model_ci"][0],
            "ndcg5_ci_high": ci_res["model_ci"][1],
            "p3": overall["p3"],
            "p5": overall["p5"],
            "r5": overall["r5"],
            "spearman": overall["spearman"],
            "mae": mae,
            "rmse": rmse,
            "r2": r2,
            "paired_delta_low": ci_res["paired_ci"][0],
            "paired_delta_high": ci_res["paired_ci"][1],
            "clears_baseline": ci_res["clears_baseline"],
        })

    # 2. Train and evaluate ML models under both feature configs
    folds = sorted(dev_df["fold"].dropna().unique())

    trained_models = [
        {"name": "Ridge", "type": "linear_reg"},
        {"name": "Logistic", "type": "linear_clf"},
        {"name": "Random_Forest", "type": "tree_reg"},
    ]
    if not skip_lgbm_reg:
        trained_models.append({"name": "LightGBM_Reg", "type": "lgbm_reg"})

    coeff_records = {"Ridge": {}, "Logistic": {}}
    rf_feature_importances = {}

    for fcfg in feature_configs:
        fset_name = fcfg["name"]
        with_exp = fcfg["with_experience"]

        X_dev, feat_cols = prepare_features(dev_df, with_experience=with_exp)
        y_dev = dev_df["fit"].values
        y_dev_binary = (y_dev >= 2).astype(int)

        # A. Grouped 5-Fold Cross Validation
        oof_preds = {m["name"]: np.zeros(len(dev_df)) for m in trained_models}

        for k in folds:
            val_idx = dev_df["fold"] == k
            train_idx = dev_df["fold"] != k

            X_tr, y_tr, yb_tr = X_dev[train_idx], y_dev[train_idx], y_dev_binary[train_idx]
            X_va = X_dev[val_idx]

            # Ridge (inner CV on alphas)
            ridge = RidgeCV(alphas=[0.01, 0.1, 1.0, 10.0, 100.0, 1000.0])
            ridge.fit(X_tr, y_tr)
            oof_preds["Ridge"][val_idx] = ridge.predict(X_va)

            # Logistic on fit >= 2 (probability as score)
            logreg = LogisticRegression(C=1.0, max_iter=1000, random_state=seed)
            logreg.fit(X_tr, yb_tr)
            oof_preds["Logistic"][val_idx] = logreg.predict_proba(X_va)[:, 1]

            # Random Forest Regressor (max_depth 4, min_samples_leaf 5)
            rf = RandomForestRegressor(n_estimators=100, max_depth=4, min_samples_leaf=5, random_state=seed)
            rf.fit(X_tr, y_tr)
            oof_preds["Random_Forest"][val_idx] = rf.predict(X_va)

            if not skip_lgbm_reg:
                lgbm = LGBMRegressor(num_leaves=7, n_estimators=100, min_child_samples=10, random_state=seed, verbose=-1)
                lgbm.fit(X_tr, y_tr)
                oof_preds["LightGBM_Reg"][val_idx] = lgbm.predict(X_va)

        # Evaluate OOF predictions
        for m in trained_models:
            mname = m["name"]
            score_col_name = f"pred_{mname}_{fset_name}"
            dev_df[score_col_name] = oof_preds[mname]

            overall, _ = evaluate_all_jobs(dev_df, score_col=score_col_name, fit_col="fit")
            ci_res = compute_bootstrap_ci_and_delta(dev_df, score_col_name, baseline_score_col="score_baseline", rounds=1000, seed=seed)

            mae = mean_absolute_error(y_dev, oof_preds[mname]) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None
            rmse = np.sqrt(mean_squared_error(y_dev, oof_preds[mname])) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None
            r2 = r2_score(y_dev, oof_preds[mname]) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None

            all_results.append({
                "system": mname,
                "feature_set": fset_name,
                "eval_scheme": "grouped_5fold",
                "ndcg3": overall["ndcg3"],
                "ndcg5": overall["ndcg5"],
                "ndcg5_ci_low": ci_res["model_ci"][0],
                "ndcg5_ci_high": ci_res["model_ci"][1],
                "p3": overall["p3"],
                "p5": overall["p5"],
                "r5": overall["r5"],
                "spearman": overall["spearman"],
                "mae": mae,
                "rmse": rmse,
                "r2": r2,
                "paired_delta_low": ci_res["paired_ci"][0],
                "paired_delta_high": ci_res["paired_ci"][1],
                "clears_baseline": ci_res["clears_baseline"],
            })

            # Save prediction CSV
            preds_file = os.path.join(out_dir, f"preds_{mname}_{fset_name}.csv")
            dev_df[["candidate_id", "job_id", score_col_name]].rename(columns={score_col_name: "score"}).to_csv(preds_file, index=False)

        # B. Leave-One-Job-Out (LOJO) Cross Validation
        lojo_preds = {m["name"]: np.zeros(len(dev_df)) for m in trained_models}

        for jid in jobs:
            val_idx = dev_df["job_id"] == jid
            train_idx = dev_df["job_id"] != jid

            X_tr, y_tr, yb_tr = X_dev[train_idx], y_dev[train_idx], y_dev_binary[train_idx]
            X_va = X_dev[val_idx]

            ridge = RidgeCV(alphas=[0.01, 0.1, 1.0, 10.0, 100.0, 1000.0])
            ridge.fit(X_tr, y_tr)
            lojo_preds["Ridge"][val_idx] = ridge.predict(X_va)

            logreg = LogisticRegression(C=1.0, max_iter=1000, random_state=seed)
            logreg.fit(X_tr, yb_tr)
            lojo_preds["Logistic"][val_idx] = logreg.predict_proba(X_va)[:, 1]

            rf = RandomForestRegressor(n_estimators=100, max_depth=4, min_samples_leaf=5, random_state=seed)
            rf.fit(X_tr, y_tr)
            lojo_preds["Random_Forest"][val_idx] = rf.predict(X_va)

            if not skip_lgbm_reg:
                lgbm = LGBMRegressor(num_leaves=7, n_estimators=100, min_child_samples=10, random_state=seed, verbose=-1)
                lgbm.fit(X_tr, y_tr)
                lojo_preds["LightGBM_Reg"][val_idx] = lgbm.predict(X_va)

        for m in trained_models:
            mname = m["name"]
            score_col_name = f"lojo_{mname}_{fset_name}"
            dev_df[score_col_name] = lojo_preds[mname]

            overall, _ = evaluate_all_jobs(dev_df, score_col=score_col_name, fit_col="fit")
            ci_res = compute_bootstrap_ci_and_delta(dev_df, score_col_name, baseline_score_col="score_baseline", rounds=1000, seed=seed)

            mae = mean_absolute_error(y_dev, lojo_preds[mname]) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None
            rmse = np.sqrt(mean_squared_error(y_dev, lojo_preds[mname])) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None
            r2 = r2_score(y_dev, lojo_preds[mname]) if m["type"] in ["linear_reg", "tree_reg", "lgbm_reg"] else None

            all_results.append({
                "system": mname,
                "feature_set": fset_name,
                "eval_scheme": "leave_one_job_out",
                "ndcg3": overall["ndcg3"],
                "ndcg5": overall["ndcg5"],
                "ndcg5_ci_low": ci_res["model_ci"][0],
                "ndcg5_ci_high": ci_res["model_ci"][1],
                "p3": overall["p3"],
                "p5": overall["p5"],
                "r5": overall["r5"],
                "spearman": overall["spearman"],
                "mae": mae,
                "rmse": rmse,
                "r2": r2,
                "paired_delta_low": ci_res["paired_ci"][0],
                "paired_delta_high": ci_res["paired_ci"][1],
                "clears_baseline": ci_res["clears_baseline"],
            })

            # Save LOJO prediction CSV
            preds_file_lojo = os.path.join(out_dir, f"preds_{mname}_{fset_name}_lojo.csv")
            dev_df[["candidate_id", "job_id", score_col_name]].rename(columns={score_col_name: "score"}).to_csv(preds_file_lojo, index=False)

        # C. Full-Dev fit for final coefficients and model-1 export
        full_ridge = RidgeCV(alphas=[0.01, 0.1, 1.0, 10.0, 100.0, 1000.0]).fit(X_dev, y_dev)
        coeff_records["Ridge"][fset_name] = dict(zip(feat_cols, full_ridge.coef_))
        coeff_records["Ridge"][fset_name]["_intercept"] = float(full_ridge.intercept_)

        full_logreg = LogisticRegression(C=1.0, max_iter=1000, random_state=seed).fit(X_dev, y_dev_binary)
        coeff_records["Logistic"][fset_name] = dict(zip(feat_cols, full_logreg.coef_[0]))
        coeff_records["Logistic"][fset_name]["_intercept"] = float(full_logreg.intercept_[0])

        full_rf = RandomForestRegressor(n_estimators=100, max_depth=4, min_samples_leaf=5, random_state=seed).fit(X_dev, y_dev)
        rf_feature_importances[fset_name] = dict(zip(feat_cols, full_rf.feature_importances_))

        # Export model-1.json (trained with experience group)
        if with_exp:
            model_1_payload = {
                "rehearsal_only": bool(is_rehearsal),
                "rehearsal_warning": "REHEARSAL DATA ONLY: This model was trained on synthetic rehearsal data and must not be used for real ranking." if is_rehearsal else None,
                "note": "Trained on synthetic rehearsal data; must not be used for real ranking." if is_rehearsal else None,
                "model_name": "model-1",
                "model_type": "Ridge",
                "version": "1.0",
                "trained_on": "dev",
                "intercept": float(full_ridge.intercept_),
                "best_alpha": float(full_ridge.alpha_),
                "feature_order": feat_cols,
                "coefficients": {col: float(coef) for col, coef in zip(feat_cols, full_ridge.coef_)},
                "fill_rules": FILL_RULES,
                "arithmetic_rule": "prediction = intercept + sum(coef[i] * feature[i])",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            # Save into the run output directory
            out_model_path = os.path.join(out_dir, "model-1.json")
            with open(out_model_path, "w", encoding="utf-8") as f:
                json.dump(model_1_payload, f, indent=2)
            print(f"Exported linear model definition to run directory: {out_model_path}")

            # Only copy to ml/models/model-1.json if --publish-model is explicitly requested
            if publish_model:
                if is_rehearsal:
                    print("\n" + "*" * 80)
                    print("  PROMINENT WARNING: PUBLISHING REHEARSAL / SYNTHETIC MODEL TO PRODUCTION!")
                    print("  This model was trained on REHEARSAL data and must NOT be used for real candidate ranking.")
                    print("*" * 80 + "\n")
                prod_model_path = os.path.join(models_dir, "model-1.json")
                with open(prod_model_path, "w", encoding="utf-8") as f:
                    json.dump(model_1_payload, f, indent=2)
                print(f"Published linear model definition to: {prod_model_path}")

    # Write results.csv
    results_df = pd.DataFrame(all_results)
    results_csv_path = os.path.join(out_dir, "results.csv")
    results_df.to_csv(results_csv_path, index=False)
    print(f"\nSaved metrics results to: {results_csv_path}")

    # Write coefficient tables
    ridge_coeff_df = pd.DataFrame(coeff_records["Ridge"])
    ridge_coeff_df.to_csv(os.path.join(out_dir, "coefficients_ridge.csv"))

    logistic_coeff_df = pd.DataFrame(coeff_records["Logistic"])
    logistic_coeff_df.to_csv(os.path.join(out_dir, "coefficients_logistic.csv"))

    rf_imp_df = pd.DataFrame(rf_feature_importances)
    rf_imp_df.to_csv(os.path.join(out_dir, "feature_importances_rf.csv"))

    # Generate results.md summary
    results_md_path = os.path.join(out_dir, "results.md")
    fmt = lambda v: f"{v:.3f}" if v is not None and not np.isnan(v) else "n/a"

    with open(results_md_path, "w", encoding="utf-8") as f:
        f.write("# Model Comparison Summary Report\n\n")
        if is_rehearsal:
            f.write("> **REHEARSAL DATA, results do not measure real ranking quality.**\n\n")

        if skip_messages:
            f.write("### Skip Rules Triggered\n")
            for sm in skip_messages:
                f.write(f"- {sm}\n")
            f.write("\n")

        # 1. Side-by-side comparison table
        f.write("### Evaluation Results Summary (Grouped 5-Fold vs Leave-One-Job-Out on Dev Set)\n\n")
        f.write("| System | Features | NDCG@5 (5-Fold) | NDCG@5 (LOJO) | P@5 (5-Fold) | P@5 (LOJO) | R@5 (5-Fold) | R@5 (LOJO) | Spearman (5-Fold) | Spearman (LOJO) | Paired Δ (5-Fold) | Paired Δ (LOJO) | Clears (5-Fold / LOJO) |\n")
        f.write("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n")

        # Pair up 5-fold and LOJO results by (system, feature_set)
        grouped_dict = {(r["system"], r["feature_set"]): r for r in all_results if r["eval_scheme"] == "grouped_5fold"}
        lojo_dict = {(r["system"], r["feature_set"]): r for r in all_results if r["eval_scheme"] == "leave_one_job_out"}

        for key in list(grouped_dict.keys()):
            r_g = grouped_dict[key]
            r_l = lojo_dict.get(key, {})
            sys_name = r_g["system"]
            fset = r_g["feature_set"]

            g_ndcg5 = f"{fmt(r_g.get('ndcg5'))}"
            l_ndcg5 = f"{fmt(r_l.get('ndcg5'))}"
            g_p5 = f"{fmt(r_g.get('p5'))}"
            l_p5 = f"{fmt(r_l.get('p5'))}"
            g_r5 = f"{fmt(r_g.get('r5'))}"
            l_r5 = f"{fmt(r_l.get('r5'))}"
            g_sp = f"{fmt(r_g.get('spearman'))}"
            l_sp = f"{fmt(r_l.get('spearman'))}"

            g_delta = f"[{fmt(r_g.get('paired_delta_low'))}, {fmt(r_g.get('paired_delta_high'))}]" if sys_name != "baseline_score" else "0.000 (ref)"
            l_delta = f"[{fmt(r_l.get('paired_delta_low'))}, {fmt(r_l.get('paired_delta_high'))}]" if sys_name != "baseline_score" else "0.000 (ref)"

            clears_g = "YES" if r_g.get("clears_baseline") else "NO"
            clears_l = "YES" if r_l.get("clears_baseline") else "NO"

            f.write(
                f"| `{sys_name}` | {fset} | {g_ndcg5} | {l_ndcg5} | {g_p5} | {l_p5} | {g_r5} | {l_r5} | {g_sp} | {l_sp} | {g_delta} | {l_delta} | **{clears_g}** / **{clears_l}** |\n"
            )

        f.write("\n### Detailed Evaluation Results (Grouped 5-Fold CV on Dev Set)\n\n")
        f.write("| System | Features | NDCG@3 | NDCG@5 (95% CI) | P@3 | P@5 | R@5 | Spearman | MAE | RMSE | R² | Paired Δ vs Baseline [95% CI] | Clears Baseline? |\n")
        f.write("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n")

        for r in all_results:
            if r["eval_scheme"] != "grouped_5fold":
                continue
            ci_str = f"{fmt(r['ndcg5'])} [{fmt(r['ndcg5_ci_low'])}, {fmt(r['ndcg5_ci_high'])}]"
            delta_str = f"[{fmt(r['paired_delta_low'])}, {fmt(r['paired_delta_high'])}]" if r["system"] != "baseline_score" else "0.000 (ref)"
            clears = "YES" if r["clears_baseline"] else "NO"
            f.write(
                f"| `{r['system']}` | {r['feature_set']} | {fmt(r['ndcg3'])} | {ci_str} | {fmt(r['p3'])} | {fmt(r['p5'])} | {fmt(r['r5'])} | {fmt(r['spearman'])} | {fmt(r['mae'])} | {fmt(r['rmse'])} | {fmt(r['r2'])} | {delta_str} | **{clears}** |\n"
            )

        f.write("\n### Detailed Evaluation Results (Leave-One-Job-Out CV on Dev Set)\n\n")
        f.write("| System | Features | NDCG@3 | NDCG@5 (95% CI) | P@3 | P@5 | R@5 | Spearman | MAE | RMSE | R² | Paired Δ vs Baseline [95% CI] | Clears Baseline? |\n")
        f.write("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n")

        for r in all_results:
            if r["eval_scheme"] != "leave_one_job_out":
                continue
            ci_str = f"{fmt(r['ndcg5'])} [{fmt(r['ndcg5_ci_low'])}, {fmt(r['ndcg5_ci_high'])}]"
            delta_str = f"[{fmt(r['paired_delta_low'])}, {fmt(r['paired_delta_high'])}]" if r["system"] != "baseline_score" else "0.000 (ref)"
            clears = "YES" if r["clears_baseline"] else "NO"
            f.write(
                f"| `{r['system']}` | {r['feature_set']} | {fmt(r['ndcg3'])} | {ci_str} | {fmt(r['p3'])} | {fmt(r['p5'])} | {fmt(r['r5'])} | {fmt(r['spearman'])} | {fmt(r['mae'])} | {fmt(r['rmse'])} | {fmt(r['r2'])} | {delta_str} | **{clears}** |\n"
            )

        f.write("\n### Ridge Regression Coefficients (`model-1`)\n\n")
        f.write("| Feature | With Experience | No Experience |\n")
        f.write("| :--- | :--- | :--- |\n")
        for feat in ridge_coeff_df.index:
            w_exp = f"{ridge_coeff_df.loc[feat, 'with_exp']:.4f}" if "with_exp" in ridge_coeff_df.columns and not pd.isna(ridge_coeff_df.loc[feat, 'with_exp']) else "-"
            no_exp = f"{ridge_coeff_df.loc[feat, 'no_exp']:.4f}" if "no_exp" in ridge_coeff_df.columns and not pd.isna(ridge_coeff_df.loc[feat, 'no_exp']) else "-"
            f.write(f"| `{feat}` | {w_exp} | {no_exp} |\n")

    print(f"Summary markdown report saved to: {results_md_path}")
    print_rehearsal_banner(is_rehearsal)
    return all_results, skip_messages, ridge_coeff_df


def main():
    parser = argparse.ArgumentParser(description="Step 8f: Machine Learning Model Comparison")
    parser.add_argument("--data", required=True, help="Path to input dataset.csv")
    parser.add_argument("--out", required=True, help="Output directory for reports and predictions")
    parser.add_argument("--seed", type=int, default=42, help="Random seed (default 42)")
    parser.add_argument("--final", action="store_true", help="Evaluate final model on test set")
    parser.add_argument("--confirm-test", action="store_true", help="Confirmation flag required for test set run")
    parser.add_argument("--publish-model", action="store_true", help="Explicitly publish model-1.json to ml/models/model-1.json")

    args = parser.parse_args()
    run_model_comparison(
        data_path=args.data,
        out_dir=args.out,
        seed=args.seed,
        is_final=args.final,
        confirm_test=args.confirm_test,
        publish_model=args.publish_model,
    )


if __name__ == "__main__":
    main()
