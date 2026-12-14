import React, { createContext, useState, useContext, useEffect } from 'react';

// 1. Create the context
const CartContext = createContext();

// 2. Create a custom hook for easy access to the context
export const useCart = () => useContext(CartContext);

// 3. Create the Provider component
export const CartProvider = ({ children }) => {
  const [cartItems, setCartItems] = useState(() => {
    const savedCart = localStorage.getItem('cartItems');
    return savedCart ? JSON.parse(savedCart) : [];
  });
  const [shippingAddress, setShippingAddress] = useState(() => {
    const savedAddress = localStorage.getItem('shippingAddress');
    return savedAddress ? JSON.parse(savedAddress) : null;
  });
  const [attachedPrescriptionId, setAttachedPrescriptionId] = useState(() => {
    const savedRxId = localStorage.getItem('attachedPrescriptionId');
    return savedRxId ? JSON.parse(savedRxId) : null;
  });

  // Save cart items to localStorage whenever they change
  useEffect(() => {
    localStorage.setItem('cartItems', JSON.stringify(cartItems));
  }, [cartItems]);

  // Save attached prescription ID to localStorage whenever it changes
  useEffect(() => {
    if (attachedPrescriptionId) {
      localStorage.setItem('attachedPrescriptionId', JSON.stringify(attachedPrescriptionId));
    } else {
      localStorage.removeItem('attachedPrescriptionId');
    }
  }, [attachedPrescriptionId]);

  // Save shipping address to localStorage whenever it changes
  useEffect(() => {
    if (shippingAddress) {
      localStorage.setItem('shippingAddress', JSON.stringify(shippingAddress));
    } else {
      localStorage.removeItem('shippingAddress');
    }
  }, [shippingAddress]);

  // Function to add a product to the cart (supports optional quantity)
  const addToCart = (product, quantity = 1) => {
    const safeQty = Math.max(1, parseInt(quantity, 10) || 1);
    setCartItems(prevItems => {
      const existingItem = prevItems.find(item => item.id === product.id);
      if (existingItem) {
        return prevItems.map(item =>
          item.id === product.id ? { ...item, quantity: item.quantity + safeQty } : item
        );
      } else {
        return [...prevItems, { ...product, quantity: safeQty }];
      }
    });
  };

  // Batch add multiple products (e.g. from AI Prescription Reader)
  const addMultipleToCart = (items, prescriptionId = null) => {
    if (!Array.isArray(items) || items.length === 0) return;

    setCartItems(prevItems => {
      const updated = [...prevItems];
      for (const entry of items) {
        const product = entry.product || entry;
        const safeQty = Math.max(1, parseInt(entry.quantity, 10) || 1);
        const existingIndex = updated.findIndex(item => item.id === product.id);
        if (existingIndex >= 0) {
          updated[existingIndex] = {
            ...updated[existingIndex],
            quantity: updated[existingIndex].quantity + safeQty,
          };
        } else {
          updated.push({ ...product, quantity: safeQty });
        }
      }
      return updated;
    });

    if (prescriptionId) {
      setAttachedPrescriptionId(prescriptionId);
    }
  };

  // Function to remove an item from the cart
  const removeFromCart = (productId) => {
    setCartItems(prevItems => prevItems.filter(item => item.id !== productId));
  };

  // Function to increase quantity
  const increaseQuantity = (productId) => {
    setCartItems(prevItems =>
      prevItems.map(item =>
        item.id === productId ? { ...item, quantity: item.quantity + 1 } : item
      )
    );
  };

  // Function to decrease quantity
  const decreaseQuantity = (productId) => {
    setCartItems(prevItems =>
      prevItems.map(item =>
        item.id === productId && item.quantity > 1
          ? { ...item, quantity: item.quantity - 1 }
          : item
      )
    );
  };

  // This is the new function to empty the cart after an order is placed
  const clearCart = () => {
    setCartItems([]);
    localStorage.removeItem('cartItems');
    setShippingAddress(null);
    localStorage.removeItem('shippingAddress');
    setAttachedPrescriptionId(null);
    localStorage.removeItem('attachedPrescriptionId');
  };

  // Calculate the total price of all items in the cart
  const cartTotal = cartItems.reduce((total, item) => total + item.price * item.quantity, 0);

  // The value that will be available to all consuming components
  const value = {
    cartItems,
    shippingAddress, // 2. Export the address
    setShippingAddress, // 3. Export the function to set it
    attachedPrescriptionId,
    setAttachedPrescriptionId,
    addToCart,
    addMultipleToCart,
    removeFromCart,
    increaseQuantity,
    decreaseQuantity,
    clearCart,    // Export the new function
    cartTotal     // Export the calculated total
  };

  return (
    <CartContext.Provider value={value}>
      {children}
    </CartContext.Provider>
  );
};