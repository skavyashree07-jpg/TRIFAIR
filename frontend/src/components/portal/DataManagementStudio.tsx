import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  createAdminStudioArtisan,
  createAdminStudioNgo,
  createAdminStudioProduct,
  createArtisanProduct,
  createNgoArtisan,
  createNgoProduct,
  getAdminStudioArtisans,
  getAdminStudioProducts,
  getAdminStudioQueue,
  getArtisanProducts,
  getArtisanProfile,
  getCrafts,
  getNgoArtisans,
  getNgoProducts,
  updateAdminStudioArtisan,
  updateAdminStudioNgo,
  updateAdminStudioProduct,
  updateArtisanProduct,
  updateArtisanProfile,
  updateNgoArtisan,
  updateNgoProduct,
} from "@/api";
import { ProductMediaManager } from "@/components/portal/ProductMediaManager";
import { RequireRole } from "@/lib/RequireRole";
import type {
  AdminArtisanRecord,
  AdminProductRecord,
  ArtisanProduct,
  ArtisanProfile,
  Craft,
  NgoArtisan,
  NgoProduct,
  ProductMediaItem,
  ProductStatus,
} from "@/types";
import { PortalLayout, PortalPageHeader } from "./PortalLayout";

type StudioRole = "admin" | "ngo" | "artisan";
type StudioProfile = {
  id: string;
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience: number | null;
  ngo_id: string | null;
  authorized_ngo_ids: string[];
  status: string;
  consent_status: string;
  story_consent_status?: string;
};
type StudioProduct = {
  id: string;
  artisan_id: string;
  craft_id: string;
  title: string;
  description: string;
  images: string[];
  media: ProductMediaItem[];
  status: ProductStatus;
  archived_at: string | null;
  materials: number;
  hours: number;
  rate: number;
  ngo_cost: number;
  shipping: number;
  listed_price: number | null;
  made_on: string | null;
  save_as_draft?: boolean;
};

type ProfileForm = {
  display_name: string;
  village: string;
  craft_id: string;
  story: string;
  years_experience: string;
  ngo_id: string;
};

type ProductForm = {
  artisan_id: string;
  owner_ngo_id: string;
  title: string;
  description: string;
  materials: string;
  hours: string;
  rate: string;
  ngo_cost: string;
  shipping: string;
  listed_price: string;
  made_on: string;
  save_as_draft: boolean;
};

type StudioNgo = { id: string; name: string; region: string; status: string };

const blankProfile: ProfileForm = {
  display_name: "",
  village: "",
  craft_id: "",
  story: "",
  years_experience: "",
  ngo_id: "",
};

const blankProduct: ProductForm = {
  artisan_id: "",
  owner_ngo_id: "",
  title: "",
  description: "",
  materials: "",
  hours: "",
  rate: "",
  ngo_cost: "",
  shipping: "",
  listed_price: "",
  made_on: "",
  save_as_draft: false,
};

function profileFromRecord(
  profile: AdminArtisanRecord | NgoArtisan | ArtisanProfile,
): StudioProfile {
  return {
    id: profile.id,
    display_name: profile.display_name,
    village: profile.village,
    craft_id: profile.craft_id,
    story: profile.story,
    years_experience: profile.years_experience ?? null,
    ngo_id: profile.ngo_id,
    authorized_ngo_ids: "authorized_ngo_ids" in profile ? profile.authorized_ngo_ids : [],
    status: profile.status,
    consent_status: profile.consent_status,
    ...(profile.story_consent_status !== undefined
      ? { story_consent_status: profile.story_consent_status }
      : {}),
  };
}

function productFromRecord(
  product: AdminProductRecord | NgoProduct | ArtisanProduct,
): StudioProduct {
  return {
    id: product.id,
    artisan_id: product.artisan_id ?? "",
    craft_id: product.craft_id ?? "",
    title: product.title ?? "Untitled product",
    description: product.description ?? "",
    images: product.images ?? [],
    media: (product.media ?? []).filter((item) => item.status === "ACTIVE"),
    status: product.status,
    archived_at: product.archived_at ?? null,
    materials: product.materials ?? 0,
    hours: product.hours ?? 0,
    rate: product.rate ?? 0,
    ngo_cost: product.ngo_cost ?? 0,
    shipping: product.shipping ?? 0,
    listed_price: product.listed_price ?? null,
    made_on: "made_on" in product ? (product.made_on ?? null) : null,
  };
}

function formForProduct(product: StudioProduct): ProductForm {
  return {
    artisan_id: product.artisan_id,
    owner_ngo_id: "",
    title: product.title,
    description: product.description,
    materials: String(product.materials),
    hours: String(product.hours),
    rate: String(product.rate),
    ngo_cost: String(product.ngo_cost),
    shipping: String(product.shipping),
    listed_price: product.listed_price === null ? "" : String(product.listed_price),
    made_on: product.made_on ?? "",
    save_as_draft: product.status === "DRAFT",
  };
}

function statusLabel(status: string) {
  return status.toLowerCase().replaceAll("_", " ");
}

export function DataManagementStudio({ role }: { role: StudioRole }) {
  const [profiles, setProfiles] = useState<StudioProfile[]>([]);
  const [products, setProducts] = useState<StudioProduct[]>([]);
  const [ngos, setNgos] = useState<StudioNgo[]>([]);
  const [crafts, setCrafts] = useState<Craft[]>([]);
  const [ownProfile, setOwnProfile] = useState<StudioProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileForm>(blankProfile);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productEditorOpen, setProductEditorOpen] = useState(false);
  const [productForm, setProductForm] = useState<ProductForm>(blankProduct);
  const [mediaProductId, setMediaProductId] = useState<string | null>(null);
  const [ngoForm, setNgoForm] = useState({ name: "", region: "" });
  const [editingNgoId, setEditingNgoId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const craftRows = await getCrafts();
      setCrafts(craftRows);
      if (role === "admin") {
        const [artisanRows, productRows, queue] = await Promise.all([
          getAdminStudioArtisans(),
          getAdminStudioProducts(),
          getAdminStudioQueue(),
        ]);
        setProfiles(artisanRows.map(profileFromRecord));
        setProducts(productRows.map(productFromRecord));
        setNgos(queue.ngo_accounts);
      } else if (role === "ngo") {
        const [artisanRows, productRows] = await Promise.all([getNgoArtisans(), getNgoProducts()]);
        setProfiles(artisanRows.map(profileFromRecord));
        setProducts(productRows.map(productFromRecord));
      } else {
        const [profile, productRows] = await Promise.all([
          getArtisanProfile(),
          getArtisanProducts(),
        ]);
        const own = profileFromRecord(profile);
        setOwnProfile(own);
        setProfiles([own]);
        setProfileForm({
          display_name: own.display_name,
          village: own.village,
          craft_id: own.craft_id,
          story: own.story,
          years_experience: own.years_experience === null ? "" : String(own.years_experience),
          ngo_id: own.ngo_id ?? "",
        });
        setProducts(productRows.map(productFromRecord));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Studio records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeProfiles = profiles.filter((profile) => profile.status === "ACTIVE");
  const activeNgos = ngos.filter((ngo) => ngo.status === "ACTIVE");
  const selectedProduct = products.find((product) => product.id === mediaProductId) ?? null;
  const selectedProfile = productForm.artisan_id
    ? (profiles.find((profile) => profile.id === productForm.artisan_id) ?? null)
    : role === "artisan"
      ? ownProfile
      : null;
  const permittedNgos = useMemo(() => {
    if (!selectedProfile) return [];
    const permitted = new Set([
      ...(selectedProfile.ngo_id ? [selectedProfile.ngo_id] : []),
      ...selectedProfile.authorized_ngo_ids,
    ]);
    return activeNgos.filter((ngo) => permitted.has(ngo.id));
  }, [activeNgos, selectedProfile]);

  function beginProfileEdit(profile?: StudioProfile) {
    setProfileEditorOpen(true);
    setEditingProfileId(profile?.id ?? null);
    setProfileForm(
      profile
        ? {
            display_name: profile.display_name,
            village: profile.village,
            craft_id: profile.craft_id,
            story: profile.story,
            years_experience:
              profile.years_experience === null ? "" : String(profile.years_experience),
            ngo_id: profile.ngo_id ?? "",
          }
        : { ...blankProfile },
    );
    setError("");
    setNotice("");
  }

  function beginProductEdit(product?: StudioProduct) {
    setProductEditorOpen(true);
    setEditingProductId(product?.id ?? null);
    setProductForm(product ? formForProduct(product) : { ...blankProduct });
    setMediaProductId(product?.id ?? null);
    setError("");
    setNotice("");
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const identity = {
        display_name: profileForm.display_name.trim(),
        village: profileForm.village.trim(),
      };
      const story = profileForm.story.trim();
      const years = profileForm.years_experience.trim()
        ? Number(profileForm.years_experience)
        : null;
      if (role === "admin") {
        if (editingProfileId) {
          await updateAdminStudioArtisan(editingProfileId, {
            ...identity,
            craft_id: profileForm.craft_id,
            ...(story ? { story } : {}),
            years_experience: years,
          });
        } else {
          await createAdminStudioArtisan({
            ...identity,
            craft_id: profileForm.craft_id,
            story,
            years_experience: years,
            ngo_id: profileForm.ngo_id || null,
          });
        }
      } else if (role === "ngo") {
        if (editingProfileId) {
          await updateNgoArtisan(editingProfileId, {
            ...identity,
            ...(story ? { story } : {}),
            years_experience: years,
          });
        } else {
          await createNgoArtisan({
            ...identity,
            craft_id: profileForm.craft_id,
            story,
            years_experience: years,
          });
        }
      } else {
        await updateArtisanProfile({
          ...identity,
          ...(story ? { story } : {}),
        });
      }
      setEditingProfileId(null);
      setProfileEditorOpen(false);
      setProfileForm({ ...blankProfile });
      setNotice(
        "Profile changes saved. This form cannot grant consent. Editing a shared story returns its story consent to pending.",
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile changes could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function saveNgo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (editingNgoId) {
        await updateAdminStudioNgo(editingNgoId, {
          name: ngoForm.name.trim(),
          region: ngoForm.region.trim(),
        });
      } else {
        await createAdminStudioNgo({
          name: ngoForm.name.trim(),
          region: ngoForm.region.trim(),
        });
      }
      setNgoForm({ name: "", region: "" });
      setEditingNgoId(null);
      setNotice("NGO record saved. New NGOs remain pending until separately approved.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "NGO record could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function productPayload() {
    return {
      title: productForm.title.trim(),
      description: productForm.description.trim(),
      materials: Number(productForm.materials),
      hours: Number(productForm.hours),
      rate: Number(productForm.rate),
      ngo_cost: Number(productForm.ngo_cost),
      shipping: Number(productForm.shipping),
      listed_price: productForm.listed_price.trim() ? Number(productForm.listed_price) : null,
      made_on: productForm.made_on || null,
      save_as_draft: productForm.save_as_draft,
    };
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = productPayload();
      if (editingProductId) {
        if (role === "admin") {
          await updateAdminStudioProduct(editingProductId, payload);
        } else if (role === "ngo") {
          await updateNgoProduct(editingProductId, payload);
        } else {
          await updateArtisanProduct(editingProductId, payload);
        }
      } else if (role === "admin") {
        if (!selectedProfile || !productForm.owner_ngo_id) {
          throw new Error("Choose an Artisan profile and an authorized active NGO.");
        }
        await createAdminStudioProduct({
          ...payload,
          artisan_id: selectedProfile.id,
          craft_id: selectedProfile.craft_id,
          owner_ngo_id: productForm.owner_ngo_id,
        });
      } else if (role === "ngo") {
        if (!selectedProfile) throw new Error("Choose an Artisan profile.");
        await createNgoProduct({
          ...payload,
          artisan_id: selectedProfile.id,
          craft_id: selectedProfile.craft_id,
        });
      } else {
        await createArtisanProduct(payload);
      }
      setProductForm({ ...blankProduct });
      setEditingProductId(null);
      setProductEditorOpen(false);
      setMediaProductId(null);
      setNotice(
        "Product saved. Approval and public visibility still follow consent and review rules.",
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Product changes could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function removeLegacyImage(url: string) {
    if (!selectedProduct) return;
    const images = selectedProduct.images.filter((image) => image !== url);
    const save_as_draft = selectedProduct.status === "DRAFT";
    if (role === "admin") {
      await updateAdminStudioProduct(selectedProduct.id, { images, save_as_draft });
    } else if (role === "ngo") {
      await updateNgoProduct(selectedProduct.id, { images, save_as_draft });
    } else {
      await updateArtisanProduct(selectedProduct.id, { images, save_as_draft });
    }
    await load();
  }

  const heading =
    role === "admin" ? "Data management" : role === "ngo" ? "Data management" : "My products";

  const content = (
    <div className="space-y-6">
      <PortalPageHeader
        title={heading}
        description="Manage supported Artisan, NGO, product, and media records using the existing authenticated portal. Consent and approval controls remain separate."
        action={
          <button className="btn" disabled={loading} onClick={() => void load()} type="button">
            Refresh
          </button>
        }
      />
      {loading && (
        <p className="notice" role="status" aria-busy="true">
          Loading records…
        </p>
      )}
      {error && (
        <p className="notice portal-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}

      {role !== "artisan" && (
        <section className="card">
          <div className="heading">
            <div>
              <h2>{role === "admin" ? "Artisan profiles" : "Managed Artisan profiles"}</h2>
              <p>
                Only schema-supported profile fields are editable here. Consent is never created or
                changed by this form.
              </p>
            </div>
            <button className="btn primary" onClick={() => beginProfileEdit()} type="button">
              Add profile
            </button>
          </div>
          {profiles.length === 0 ? (
            <p className="notice">No Artisan profiles are available to this account.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {profiles.map((profile) => (
                <article className="rounded-md border border-border p-3" key={profile.id}>
                  <h3>{profile.display_name}</h3>
                  <p>
                    {profile.village} · {profile.craft_id}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Profile {statusLabel(profile.status)} · consent {profile.consent_status}
                  </p>
                  <button
                    className="btn"
                    disabled={profile.status !== "ACTIVE"}
                    onClick={() => beginProfileEdit(profile)}
                    type="button"
                  >
                    Edit profile
                  </button>
                </article>
              ))}
            </div>
          )}
          {profileEditorOpen ? (
            <ProfileEditor
              crafts={crafts}
              editingProfileId={editingProfileId}
              ngos={ngos}
              profile={profiles.find((item) => item.id === editingProfileId) ?? null}
              form={profileForm}
              busy={busy}
              role={role}
              setForm={setProfileForm}
              onCancel={() => {
                setEditingProfileId(null);
                setProfileEditorOpen(false);
                setProfileForm({ ...blankProfile });
              }}
              onSubmit={saveProfile}
            />
          ) : null}
          {role === "admin" && (
            <section className="mt-6 border-t border-border pt-4">
              <h2>NGO records</h2>
              {ngos.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {ngos.map((ngo) => (
                    <div className="rounded-md border border-border p-3" key={ngo.id}>
                      <strong>{ngo.name}</strong>
                      <p className="text-sm">
                        {ngo.region} · {statusLabel(ngo.status)}
                      </p>
                      <button
                        className="btn"
                        onClick={() => {
                          setEditingNgoId(ngo.id);
                          setNgoForm({ name: ngo.name, region: ngo.region });
                        }}
                        type="button"
                      >
                        Edit NGO
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <form className="form" onSubmit={(event) => void saveNgo(event)}>
                <h3>{editingNgoId ? "Edit NGO" : "Add NGO"}</h3>
                <div className="fields">
                  <label>
                    NGO name
                    <input
                      maxLength={160}
                      onChange={(event) => setNgoForm({ ...ngoForm, name: event.target.value })}
                      required
                      value={ngoForm.name}
                    />
                  </label>
                  <label>
                    Region
                    <input
                      maxLength={120}
                      onChange={(event) => setNgoForm({ ...ngoForm, region: event.target.value })}
                      required
                      value={ngoForm.region}
                    />
                  </label>
                </div>
                <div>
                  <button className="btn primary" disabled={busy} type="submit">
                    {editingNgoId ? "Save NGO" : "Create NGO"}
                  </button>
                  {editingNgoId && (
                    <button
                      className="btn"
                      onClick={() => {
                        setEditingNgoId(null);
                        setNgoForm({ name: "", region: "" });
                      }}
                      type="button"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </section>
          )}
        </section>
      )}

      {role === "artisan" && ownProfile && (
        <section className="card">
          <h2>Profile information</h2>
          <p>
            Update your profile information. Consent decisions remain available in Consent &amp;
            Privacy.
          </p>
          <ProfileEditor
            crafts={crafts}
            editingProfileId={ownProfile.id}
            ngos={[]}
            profile={ownProfile}
            form={profileForm}
            busy={busy}
            role={role}
            setForm={setProfileForm}
            onCancel={() => beginProfileEdit(ownProfile)}
            onSubmit={saveProfile}
          />
        </section>
      )}

      <section className="card">
        <div className="heading">
          <div>
            <h2>Products and media</h2>
            <p>
              Product edits return approved products to review. Drafts are not listed or
              QR-verified.
            </p>
          </div>
          <button className="btn primary" onClick={() => beginProductEdit()} type="button">
            Add product
          </button>
        </div>
        {products.length === 0 ? (
          <p className="notice">No products are available to this account.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {products.map((product) => (
              <article className="rounded-md border border-border p-3" key={product.id}>
                <h3>{product.title}</h3>
                <p>{product.description || "No description provided."}</p>
                <p className="text-sm text-muted-foreground">
                  {product.id} · {product.archived_at ? "archived" : statusLabel(product.status)} ·{" "}
                  {product.media.length} managed media
                </p>
                <button
                  className="btn"
                  disabled={Boolean(product.archived_at) || product.status === "REVOKED"}
                  onClick={() => beginProductEdit(product)}
                  type="button"
                >
                  Edit product
                </button>
                <button
                  className="btn"
                  disabled={Boolean(product.archived_at) || product.status === "REVOKED"}
                  onClick={() => {
                    setMediaProductId(product.id);
                    setEditingProductId(null);
                  }}
                  type="button"
                >
                  Manage media
                </button>
              </article>
            ))}
          </div>
        )}
        {productEditorOpen && (
          <ProductEditor
            role={role}
            artisans={activeProfiles}
            ngos={permittedNgos}
            selectedProfile={selectedProfile}
            form={productForm}
            editing={editingProductId !== null}
            busy={busy}
            setForm={setProductForm}
            onCancel={() => {
              setEditingProductId(null);
              setProductEditorOpen(false);
              setProductForm({ ...blankProduct });
            }}
            onSubmit={saveProduct}
          />
        )}
        {selectedProduct && (
          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3>Media for {selectedProduct.title}</h3>
              <button className="btn" onClick={() => setMediaProductId(null)} type="button">
                Close media manager
              </button>
            </div>
            <ProductMediaManager
              productId={selectedProduct.id}
              media={selectedProduct.media}
              legacyImages={selectedProduct.images.filter(
                (url) => !selectedProduct.media.some((item) => item.url === url),
              )}
              onChanged={() => void load()}
              onRemoveLegacyImage={removeLegacyImage}
            />
          </div>
        )}
      </section>
    </div>
  );

  if (role === "admin" || role === "ngo") {
    const activePath = role === "admin" ? "/admin/studio" : "/ngo/studio";
    return (
      <RequireRole allowedRoles={[role]}>
        <PortalLayout role={role} activePath={activePath}>
          {content}
        </PortalLayout>
      </RequireRole>
    );
  }

  return (
    <RequireRole allowedRoles={["artisan"]}>
      <main className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-primary">TRIFAIR / ARTISAN PORTAL</p>
            <h1 className="font-heading text-3xl">Product and media studio</h1>
          </div>
          <div className="flex gap-2">
            <Link className="btn" to="/artisan/dashboard">
              My dashboard
            </Link>
            <Link className="btn" to="/artisan/consent">
              Consent &amp; Privacy
            </Link>
          </div>
        </header>
        <div className="portal-main">{content}</div>
      </main>
    </RequireRole>
  );
}

function ProfileEditor({
  crafts,
  editingProfileId,
  ngos,
  profile,
  form,
  busy,
  role,
  setForm,
  onCancel,
  onSubmit,
}: {
  crafts: Craft[];
  editingProfileId: string | null;
  ngos: StudioNgo[];
  profile: StudioProfile | null;
  form: ProfileForm;
  busy: boolean;
  role: StudioRole;
  setForm: (form: ProfileForm) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const showStory = role === "artisan" || !profile || profile.story_consent_status === "consented";
  return (
    <form className="form mt-5 border-t border-border pt-4" onSubmit={onSubmit}>
      <h3>
        {role === "artisan"
          ? "Edit my profile"
          : editingProfileId
            ? "Edit Artisan profile"
            : "Create Artisan profile"}
      </h3>
      <div className="fields">
        <label>
          Display name or alias
          <input
            maxLength={120}
            onChange={(event) => setForm({ ...form, display_name: event.target.value })}
            required
            value={form.display_name}
          />
        </label>
        <label>
          Village
          <input
            maxLength={120}
            onChange={(event) => setForm({ ...form, village: event.target.value })}
            required
            value={form.village}
          />
        </label>
        {role !== "ngo" || !editingProfileId ? (
          <label>
            Craft
            <select
              disabled={role === "artisan"}
              onChange={(event) => setForm({ ...form, craft_id: event.target.value })}
              required
              value={form.craft_id}
            >
              <option value="">Select a craft</option>
              {crafts.map((craft) => (
                <option key={craft.id} value={craft.id}>
                  {craft.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Craft ID
            <input readOnly value={form.craft_id} />
          </label>
        )}
        {role !== "artisan" && (
          <label>
            Years of experience
            <input
              max={100}
              min={0}
              onChange={(event) => setForm({ ...form, years_experience: event.target.value })}
              type="number"
              value={form.years_experience}
            />
          </label>
        )}
        {role === "admin" && !editingProfileId && (
          <label>
            NGO relationship
            <select
              onChange={(event) => setForm({ ...form, ngo_id: event.target.value })}
              value={form.ngo_id}
            >
              <option value="">Independent profile</option>
              {ngos
                .filter((ngo) => ngo.status === "ACTIVE")
                .map((ngo) => (
                  <option key={ngo.id} value={ngo.id}>
                    {ngo.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {showStory ? (
        <label>
          Artisan story
          <textarea
            maxLength={4000}
            onChange={(event) => setForm({ ...form, story: event.target.value })}
            value={form.story}
          />
        </label>
      ) : (
        <p className="notice">
          The existing story is private because story consent is not active. It is not modified
          here.
        </p>
      )}
      <p className="notice">
        New profiles start with pending consent. This form cannot grant consent. Editing a shared
        story returns its story consent to pending.
      </p>
      <div>
        <button className="btn primary" disabled={busy} type="submit">
          Save profile
        </button>
        {role !== "artisan" && (
          <button className="btn" onClick={onCancel} type="button">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function ProductEditor({
  role,
  artisans,
  ngos,
  selectedProfile,
  form,
  editing,
  busy,
  setForm,
  onCancel,
  onSubmit,
}: {
  role: StudioRole;
  artisans: StudioProfile[];
  ngos: StudioNgo[];
  selectedProfile: StudioProfile | null;
  form: ProductForm;
  editing: boolean;
  busy: boolean;
  setForm: (form: ProductForm) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="form mt-5 border-t border-border pt-4" onSubmit={onSubmit}>
      <h3>{editing ? "Edit product" : "Create product"}</h3>
      {!editing && role !== "artisan" && (
        <div className="fields">
          <label>
            Artisan profile
            <select
              onChange={(event) =>
                setForm({
                  ...form,
                  artisan_id: event.target.value,
                  owner_ngo_id: "",
                })
              }
              required
              value={form.artisan_id}
            >
              <option value="">Choose exact profile</option>
              {artisans.map((artisan) => (
                <option key={artisan.id} value={artisan.id}>
                  {artisan.display_name} ({artisan.id})
                </option>
              ))}
            </select>
          </label>
          {role === "admin" && (
            <label>
              Authorized NGO owner
              <select
                onChange={(event) => setForm({ ...form, owner_ngo_id: event.target.value })}
                required
                value={form.owner_ngo_id}
              >
                <option value="">Choose authorized NGO</option>
                {ngos.map((ngo) => (
                  <option key={ngo.id} value={ngo.id}>
                    {ngo.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selectedProfile && (
            <p className="notice">
              Consent status: {selectedProfile.consent_status}. Product approval will remain blocked
              until valid Artisan consent is recorded.
            </p>
          )}
        </div>
      )}
      <div className="fields">
        <label>
          Product title
          <input
            maxLength={160}
            onChange={(event) => setForm({ ...form, title: event.target.value })}
            required
            value={form.title}
          />
        </label>
        <label>
          Date made
          <input
            onChange={(event) => setForm({ ...form, made_on: event.target.value })}
            type="date"
            value={form.made_on}
          />
        </label>
        <label>
          Materials cost
          <input
            min={0}
            onChange={(event) => setForm({ ...form, materials: event.target.value })}
            required
            type="number"
            step="0.01"
            value={form.materials}
          />
        </label>
        <label>
          Hours of work
          <input
            min={0}
            onChange={(event) => setForm({ ...form, hours: event.target.value })}
            required
            type="number"
            step="0.1"
            value={form.hours}
          />
        </label>
        <label>
          Artisan hourly rate
          <input
            min={0}
            onChange={(event) => setForm({ ...form, rate: event.target.value })}
            required
            type="number"
            step="0.01"
            value={form.rate}
          />
        </label>
        <label>
          NGO cost
          <input
            min={0}
            onChange={(event) => setForm({ ...form, ngo_cost: event.target.value })}
            required
            type="number"
            step="0.01"
            value={form.ngo_cost}
          />
        </label>
        <label>
          Shipping
          <input
            min={0}
            onChange={(event) => setForm({ ...form, shipping: event.target.value })}
            required
            type="number"
            step="0.01"
            value={form.shipping}
          />
        </label>
        <label>
          Suggested listed price
          <input
            min={0}
            onChange={(event) => setForm({ ...form, listed_price: event.target.value })}
            type="number"
            step="0.01"
            value={form.listed_price}
          />
        </label>
      </div>
      <label>
        Product description
        <textarea
          maxLength={4000}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
          value={form.description}
        />
      </label>
      <label className="checks">
        <span>
          <input
            checked={form.save_as_draft}
            onChange={(event) => setForm({ ...form, save_as_draft: event.target.checked })}
            type="checkbox"
          />
          Save as draft
        </span>
      </label>
      <div>
        <button className="btn primary" disabled={busy} type="submit">
          Save product
        </button>
        <button className="btn" onClick={onCancel} type="button">
          Cancel
        </button>
      </div>
    </form>
  );
}
