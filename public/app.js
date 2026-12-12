const productsElement = document.querySelector("#products");
const statusElement = document.querySelector("#status");
const form = document.querySelector("#search-form");
const sortSelect = document.querySelector("#sort");
const languageButton = document.querySelector("#language-toggle");

function formatPrice(cents) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function renderProducts(products) {
  productsElement.replaceChildren();
  for (const product of products) {
    const card = document.createElement("article");
    card.className = "product-card";
    if (product.image_url) {
      const image = document.createElement("img");
      image.src = product.image_url;
      image.alt = product.title;
      image.loading = "lazy";
      card.append(image);
    }
    const copy = document.createElement("div");
    copy.className = "product-copy";
    const title = document.createElement("h3");
    title.textContent = product.title;
    const price = document.createElement("p");
    price.textContent = formatPrice(product.price_cents);
    copy.append(title, price);
    card.append(copy);
    productsElement.append(card);
  }
}

async function loadProducts() {
  statusElement.textContent = "Loading products…";
  const params = new URLSearchParams({ sort: sortSelect.value });
  const search = document.querySelector("#search").value.trim();
  if (search) params.set("q", search);
  try {
    const response = await fetch(`/api/products?${params}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Unable to load products");
    renderProducts(body.products);
    statusElement.textContent = body.products.length ? "" : "No products found.";
  } catch {
    renderProducts([]);
    statusElement.textContent = "Products are temporarily unavailable.";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  loadProducts();
});
sortSelect.addEventListener("change", loadProducts);
languageButton.addEventListener("click", () => {
  const isUrdu = document.documentElement.lang === "ur";
  document.documentElement.lang = isUrdu ? "en" : "ur";
  document.documentElement.dir = isUrdu ? "ltr" : "rtl";
  document.querySelectorAll("[data-en][data-ur]").forEach((element) => {
    element.textContent = isUrdu ? element.dataset.en : element.dataset.ur;
  });
  document.querySelectorAll("[data-en-placeholder][data-ur-placeholder]").forEach((element) => {
    element.placeholder = isUrdu ? element.dataset.enPlaceholder : element.dataset.urPlaceholder;
  });
  languageButton.textContent = isUrdu ? "اردو" : "English";
});

loadProducts();
